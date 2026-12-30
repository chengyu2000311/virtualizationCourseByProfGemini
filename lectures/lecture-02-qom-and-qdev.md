# Lecture 2: QOM & qdev — Building a Virtual Motherboard in C

> **CS 290Q: QEMU Architecture & Virtualization Engineering**
> Codebase snapshot: QEMU `11.2.50` (`v11.2.0-562-ga8576ec53c`) · Target: `qemu-system-aarch64 -M virt`

---

## Learning Objectives

After completing this lecture and Lab 2, you should be able to:

1. Explain how **QOM (QEMU Object Model)** implements classes, single inheritance, interfaces, properties, and reference counting in plain C (`TypeInfo` -> `TypeImpl` -> `ObjectClass` -> `Object`).
2. Contrast **QOM composition trees** (`/machine`, `child<>`, `link<>`) with **qdev bus topology** (`main-system-bus`, `virtio-mmio-bus.*`).
3. Distinguish **`instance_init`** (must be side-effect-free for introspection) from **`DeviceClass.realize`** (can fail, wires MMIO regions and IRQs).
4. Trace how [`hw/arm/virt.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c#L2891) assembles CPUs, RAM, GICv3, PL011, and VirtIO-MMIO slots on a virtual motherboard.

---

## 1. QOM: Object Orientation in Pure C

### 1.1 Why QEMU Built QOM

Early QEMU used ad-hoc C structs and function pointers scattered across devices. As the number of machines, CPUs, backends, and hot-pluggable devices grew, QEMU needed a uniform way to support:

- **Single inheritance** (e.g., `pl011` -> `sys-bus-device` -> `device` -> `object`)
- **Multiple interfaces** (e.g., `TYPE_HOTPLUG_HANDLER`, `TYPE_RESETTABLE_INTERFACE`)
- **Runtime-introspectable properties** exposed via `-device`, QMP, and HMP
- **Unified lifecycle & reference counting** (`object_ref()` / `object_unref()`)

```mermaid
flowchart TD
    TI["TypeInfo (static C descriptor)"] -->|"type_register_static()"| TIMPL["TypeImpl (global type hash table)"]
    TIMPL -->|"lazy class_init()"| OC["ObjectClass (shared vtable)"]
    OC -->|"object_new() / instance_init()"| OBJ["Object (per-instance state)"]
    OBJ --> DEV["DeviceState (TYPE_DEVICE)"]
    DEV --> SBD["SysBusDevice (TYPE_SYS_BUS_DEVICE)"]
    SBD --> PL011["PL011State (pl011 UART)"]
```

### 1.2 Registration, Instantiation & Properties

Every QOM type begins as a `static const TypeInfo` registered at startup via [`type_register_static()`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c#L180). No class structs or objects are allocated until first use:

- **`object_new(typename)`** ([`qom/object.c:722`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c#L722)): looks up `TypeImpl`, allocates `instance_size` bytes on the heap, and calls `object_initialize_with_type()`.
- **`object_initialize_with_type()`** ([`qom/object.c:498`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c#L498)): ensures the `ObjectClass` is initialized (calling parent `class_init` top-down first), then invokes every `instance_init` callback from base class down to subclass.
- **`object_property_add()`** ([`qom/object.c:1397`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c#L1397)): attaches typed getter/setter properties (`bool`, `uint32`, `string`, `child<>`, `link<>`) to an instance.

### 1.3 Two Kinds of Ownership: `child<>` vs `link<>`

QOM models the machine as a **directed graph** built from two property kinds:

- **`child<type>` (Composition / Ownership)**: Forms a strict tree rooted at `/`. Deleting a parent drops its children's references. Example: `/machine/uart0` or `/machine/unattached/device[0]`.
- **`link<type>` (Reference / Pointer)**: Non-owning pointer connecting two objects anywhere in the graph. Example: connecting a device's `chardev` backend or a machine's `confidential-guest-support` property.

---

## 2. qdev: Device Lifecycle & Bus Topology

### 2.1 `instance_init` vs `DeviceClass.realize`

`TYPE_DEVICE` adds a hardware-specific lifecycle on top of QOM. The critical split is:

| Phase | Callback / Entry | May Fail? | Allowed Work |
| :--- | :--- | :---: | :--- |
| **1. Construction** | `TypeInfo.instance_init` | **No** | Zero-init defaults, add instance properties, init empty `MemoryRegion` metadata |
| **2. Configuration** | Pre-realize property setters | Yes | CLI `-device prop=val` or board helper `qdev_prop_set_*()` |
| **3. Realization** | [`qdev_realize()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/core/qdev.c#L265) -> [`device_set_realized()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/core/qdev.c#L500) | **Yes** (`Error **errp`) | Validate properties, allocate host backends, map MMIO, attach IRQs, finalize child buses |
| **4. Reset / Runtime** | `ResettableClass` / MMIO callbacks | — | Guest-visible execution |
| **5. Unrealization** | `DeviceClass.unrealize` | No | Tear down resources on hot-unplug |

> **Why keep `instance_init` side-effect-free?** Commands like `-device pl011,help` and QMP introspection **instantiate every device temporarily just to read its properties**, without ever realizing it. Side effects (opening host files, registering timers, mutating global state) inside `instance_init` would break introspection and leak resources.

### 2.2 What `device_set_realized()` Does Under the Hood

When [`qdev_realize(dev, bus, &err)`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/core/qdev.c#L265) sets the `"realized"` boolean property to `true`, [`device_set_realized()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/core/qdev.c#L500):

1. Parents the device onto its bus (if attached) or `/machine/unattached` (if orphan).
2. Calls `dc->realize(dev, &local_err)` to perform hardware initialization.
3. Automatically realizes all child buses attached to the device.
4. Marks static properties read-only — post-realize attempts to change static config fail cleanly.
5. Notifies any hotplug listener if `phase_check(PHASE_MACHINE_READY)` is true.

---

## 3. Anatomy of ARM `virt`: Dissecting `hw/arm/virt.c`

### 3.1 Memory Map Table (`base_memmap[]`)

Rather than scattering magic addresses across helper functions, [`hw/arm/virt.c:174`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c#L174) centralizes the entire physical layout in `base_memmap[]`:

- `VIRT_FLASH` (`0x00000000`, 128 MiB split into `flash0` + `flash1`)
- `VIRT_GIC_DIST` (`0x08000000`, 64 KiB) & `VIRT_GIC_REDIST` (`0x080a0000`)
- `VIRT_UART0` (`0x09000000`, 4 KiB — PL011)
- `VIRT_MMIO` (`0x0a000000`, 32 slots × `0x200` bytes each)
- `VIRT_MEM` (`0x40000000`, guest RAM base)

### 3.2 How `machvirt_init()` Wires the Motherboard

[`virt_machine_class_init()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c#L4168) registers [`machvirt_init()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c#L2891) as `mc->init`. Inside `machvirt_init()`, the board executes a clean assembly sequence:

```mermaid
flowchart LR
    M["machvirt_init()"] --> CPU["1. Create vCPUs\n(object_new + qdev_realize)"]
    CPU --> RAM["2. Attach RAM\n(mach-virt.ram -> 0x40000000)"]
    RAM --> GIC["3. create_gic()\nhw/arm/virt.c:1478"]
    GIC --> UART["4. create_uart()\nhw/arm/virt.c:1512"]
    UART --> VIO["5. create_virtio_devices()\nhw/arm/virt.c:1721"]
    VIO --> FDT["6. Load firmware / kernel / DTB"]
```

Notice how each peripheral helper follows the exact same 3-step `SysBusDevice` pattern:
1. Create device instance (`qdev_new("pl011")` or `qdev_new("virtio-mmio")`).
2. Configure properties (e.g., `chardev`, IRQ numbers, `force-legacy`).
3. Call `sysbus_realize_and_unref()`, then map its MMIO region (`sysbus_mmio_map()`) and connect its IRQ output (`sysbus_connect_irq()`).

Compare [`create_gic()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c#L1478), [`create_uart()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c#L1512), and [`create_virtio_devices()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c#L1721): even complex subsystems like GICv3 and 32 VirtIO-MMIO buses reuse the identical QOM + qdev contract.

---

## 4. Required Reading

### 4.1 Local Source Reading List

- [`qom/object.c:180`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c#L180) — `type_register_static()` turning `TypeInfo` descriptors into `TypeImpl` entries.
- [`qom/object.c:498-520`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c#L498-520) — `object_initialize_with_type()` running top-down `class_init` and `instance_init`.
- [`qom/object.c:722`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c#L722) — `object_new()` heap allocation and type instantiation.
- [`qom/object.c:1397`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c#L1397) — `object_property_add()` dynamic property registration.
- [`hw/core/qdev.c:265`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/core/qdev.c#L265) — `qdev_realize()` setting the `"realized"` property.
- [`hw/core/qdev.c:500`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/core/qdev.c#L500) — `device_set_realized()` invoking `dc->realize`, child buses, and hotplug hooks.
- [`hw/arm/virt.c:174`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c#L174) — `base_memmap[]` physical address map for ARM `virt`.
- [`hw/arm/virt.c:1478-1535`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c#L1478-1535) — `create_gic()` and `create_uart()` board helpers.
- [`hw/arm/virt.c:1721`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c#L1721) — `create_virtio_devices()` instantiating 32 `virtio-mmio` slots.
- [`hw/arm/virt.c:2891`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c#L2891) — `machvirt_init()` top-level motherboard assembly.

### 4.2 Theory & Official References

- Official QOM documentation: [`docs/devel/qom.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/qom.rst) — Type model, inheritance, interfaces, and composition.
- Official qdev API documentation: [`docs/devel/qdev-api.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/qdev-api.rst) — Realization, buses, GPIO, and hotplug contracts.

---

## 5. Hands-on Lab 2 (Exploring QOM & qdev Live)

```bash
export QEMU_REPO=/path/to/your/qemu
export QEMU_BIN="$QEMU_REPO/build/qemu-system-aarch64"
```

### Lab 2.1: Introspect Machine & Device Properties Without Booting

Ask QEMU to instantiate `virt` and `pl011` solely for property introspection:

```bash
$QEMU_BIN -M virt,help | head -n 30
$QEMU_BIN -device pl011,help
```

**What to observe**:
1. Every printed line corresponds to a QOM property registered via `object_property_add*()` or `DeviceClass.props`.
2. Notice types such as `bool`, `string`, `link<chardev>`, and `OnOffAuto`. Because `pl011` is never realized during `-device pl011,help`, this proves why `instance_init` must remain side-effect-free.

---

### Lab 2.2: Compare QOM Composition (`info qom-tree`) vs Bus Topology (`info qtree`)

```bash
$QEMU_BIN -M virt -accel tcg -cpu cortex-a57 \
  -display none -serial none -monitor stdio -S
```

At the `(qemu)` prompt, run:

```text
qom-list /machine
info qom-tree /machine
info qtree
quit
```

**What to observe**:
1. `qom-list /machine` shows top-level properties (`type`, `kernel`, `smp`, `memory`, `confidential-guest-support` as `link<>`).
2. `info qom-tree /machine` shows the **ownership tree** (`/machine/unattached/device[0]`, `/machine/fw_cfg`, memory region children).
3. `info qtree` shows the **hardware bus topology** (`main-system-bus` with `virtio-mmio` slots, each hosting its own `virtio-mmio-bus.*` child bus).

---

### Lab 2.3: Watch `machvirt_init()` Realize Devices in `lldb`

```bash
lldb -- $QEMU_BIN -M virt -accel tcg -cpu cortex-a57 \
  -display none -serial none -monitor stdio -S
```

Set breakpoints on the three board helpers and step through motherboard assembly:

```text
b machvirt_init
b create_gic
b create_uart
b create_virtio_devices
run
c
c
c
```

Each hit confirms the exact call order shown in Section 3.2. Run `bt 6` at `create_uart` to see `qmp_x_exit_preconfig()` -> `qemu_init_board()` -> `machine_run_board_init()` -> `machvirt_init()` -> `create_uart()`.

---

## 6. Recitation / Checkpoints

### Q1. Introspection Hazard: What goes wrong if a device opens a host socket or starts a periodic timer inside `instance_init` instead of `realize`?

<details>
<summary>Show reference answer</summary>

Commands such as `-device <name>,help` and QMP `device-list-properties` call `object_new()` (which runs `instance_init`) and then `object_unref()` without ever calling `realize`. Side effects like opening sockets, allocating host hardware, or registering timers inside `instance_init` execute during introspection, fail when host resources are unavailable, or leak state.

</details>

### Q2. Ownership vs Reference: Why is `confidential-guest-support` on `/machine` a `link<>` property rather than a `child<>` property?

<details>
<summary>Show reference answer</summary>

A `child<>` property denotes strict tree ownership (the parent controls the child's lifetime). Objects like `confidential-guest-support` or `chardev` backends are created independently (e.g. via `-object` / `-chardev`) and owned by `/objects` or `/chardevs`. Using a `link<>` property lets `/machine` reference the object cleanly without taking conflicting ownership.

</details>

### Q3. Tree Divergence: Why do `info qom-tree /machine` and `info qtree` show different hierarchies for the same VM?

<details>
<summary>Show reference answer</summary>

`info qom-tree` traverses **QOM `child<>` ownership** (every object, including containers, `memory-region`s, and `irq` pins, lives somewhere under `/`). `info qtree` traverses **qdev bus topology** (`BusState` -> `DeviceState` -> child `BusState`), matching how real hardware buses carry devices and MMIO/IRQ lines.

</details>

### Q4. Post-Realize Safety: Why does `device_set_realized()` reject modifications to static properties after realization succeeds?

<details>
<summary>Show reference answer</summary>

During `realize`, a device validates its static properties and translates them into concrete runtime state (mapping MMIO windows, sizing FIFOs, wiring IRQs, negotiating backend features). Changing static properties afterward would leave software state inconsistent with what the guest OS already discovered or programmed.

</details>

### Q5. Board Design: What architectural advantage does `hw/arm/virt.c` get from centralizing addresses in `base_memmap[]`?

<details>
<summary>Show reference answer</summary>

`base_memmap[]` provides a single source of truth shared by device mapping helpers (`create_gic()`, `create_uart()`, `create_virtio_devices()`), DTB/ACPI table generators, and firmware loaders. Updating a base address or region size prevents silent mismatches between where QEMU maps a device and where the guest kernel expects to find it.

</details>

---

## Next Lecture Preview

**Lecture 3: Memory Subsystem & MMIO Dispatch**
Now that we know how `machvirt_init()` instantiates devices and calls `sysbus_mmio_map()`, we will open [`system/memory.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c) to trace how hierarchical `MemoryRegion` trees flatten into RCU-protected `FlatView` snapshots and route guest loads/stores to either host RAM or device callbacks.
