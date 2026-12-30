<!-- section: Cover & Objectives -->
# Lecture 2: QOM & qdev — Building a Virtual Motherboard in C

**CS 290Q · QEMU Architecture & Virtualization Engineering**

- Core subsystems: [`qom/object.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c) · [`hw/core/qdev.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/core/qdev.c) · [`hw/arm/virt.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c)

### Four Core Objectives
1. Explain how **QOM** implements classes, inheritance, interfaces, and properties in C
2. Distinguish **QOM composition (`child<>` / `link<>`)** from **qdev bus topology**
3. Contrast side-effect-free **`instance_init`** with fallible **`DeviceClass.realize`**
4. Trace how `machvirt_init()` wires CPUs, RAM, GICv3, PL011, and VirtIO-MMIO slots

<!-- notes:
In Lecture 1 we watched `qmp_x_exit_preconfig()` advance from `PHASE_LATE_BACKENDS_CREATED` to `PHASE_MACHINE_INITIALIZED`. Lecture 2 zooms straight inside `machine_run_board_init()` to see *how* QEMU actually constructs objects, devices, and an entire ARM64 `virt` motherboard in plain C.
-->

---

<!-- section: 1.1 QOM Hierarchy -->
## QOM: Object Orientation in Pure C

```mermaid
flowchart TD
    TI["TypeInfo (static C struct)"] -->|"type_register_static()"| TIMPL["TypeImpl (hash table)"]
    TIMPL -->|"lazy class_init()"| OC["ObjectClass (shared vtable)"]
    OC -->|"object_new() / instance_init()"| OBJ["Object (per-instance state)"]
    OBJ --> DEV["DeviceState"]
    DEV --> SBD["SysBusDevice"]
    SBD --> PL011["PL011State (UART)"]
```

- **Single inheritance** + **multiple interfaces** (e.g. `Resettable`, `HotplugHandler`)
- **Uniform reference counting**: `object_ref()` / `object_unref()`
- **No upfront allocation**: `ObjectClass` is built lazily on first use

<!-- notes:
`TypeInfo` is pure compile-time metadata registered by `type_init()` constructors before `main()` finishes booting subsystems. See `type_register_static()` at `qom/object.c:180`.
-->

---

<!-- section: 1.2–1.3 Properties & Graphs -->
## QOM Properties: `child<>` Ownership vs `link<>` References

- [`object_new()`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c#L722) allocates instance memory and runs `instance_init()` base-to-derived
- [`object_property_add()`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c#L1397) attaches runtime-introspectable getters/setters

| Property Kind | Meaning | Lifetime Effect | Example |
| :--- | :--- | :--- | :--- |
| **`child<type>`** | Composition / ownership | Strict tree rooted at `/` | `/machine/fw_cfg`, `/machine/unattached/device[0]` |
| **`link<type>`** | Non-owning pointer | Connects across subtrees | `chardev`, `confidential-guest-support` |

<!-- notes:
This distinction explains why `-object memory-backend-ram,id=m0` can live under `/objects/m0` while `/machine` simply holds a `link<>` pointing to it instead of owning it twice.
-->

---

<!-- section: 2.1 Lifecycle -->
<!-- widget: qom -->
## Interactive Explorer: QOM Lifecycle & ARM `virt` Tree

Every `TYPE_DEVICE` progresses through **`instance_init` -> property config -> `realize` -> runtime / reset -> `unrealize`**.

<!-- notes:
Switch between the **Lifecycle** stages and the **Composition Tree** view above to compare how `qdev_realize()` transitions a device from inert metadata into live MMIO/IRQ hardware, and how `/machine` organizes CPUs, GICv3, PL011, and VirtIO-MMIO slots.
-->

---

<!-- section: 2.1 Crucial Rule -->
## The Golden Rule: `instance_init` vs `DeviceClass.realize`

| Phase | Entry Point | Can Fail? | Rule |
| :--- | :--- | :---: | :--- |
| **1. `instance_init`** | `object_new()` | **No** | Defaults & properties only — **zero side effects** |
| **2. Property set** | CLI / `qdev_prop_set_*()` | Yes | Static configuration before realize |
| **3. `realize`** | [`qdev_realize()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/core/qdev.c#L265) | **Yes** (`errp`) | Validate, attach host backends, map MMIO, wire IRQs |
| **4. Post-realize** | Runtime / reset | — | Static properties become **read-only** |

> **Why?** `-device pl011,help` creates and destroys the object **without realizing it**.

<!-- notes:
Inside `hw/core/qdev.c:500` (`device_set_realized()`), QEMU also realizes all child buses automatically and triggers hotplug handlers if `PHASE_MACHINE_READY` has already been reached.
-->

---

<!-- section: 3.1 Memory Map -->
## ARM `virt` Single Source of Truth: `base_memmap[]`

Centralized in [`hw/arm/virt.c:174`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c#L174):

| Region Constant | Base Address | Size / Purpose |
| :--- | :--- | :--- |
| `VIRT_FLASH` | `0x00000000` | 128 MiB (`flash0` + `flash1`) |
| `VIRT_GIC_DIST` | `0x08000000` | 64 KiB GICv3 Distributor |
| `VIRT_GIC_REDIST` | `0x080a0000` | GICv3 Redistributor |
| `VIRT_UART0` | `0x09000000` | 4 KiB PL011 Serial UART |
| `VIRT_MMIO` | `0x0a000000` | 32 × `0x200` VirtIO-MMIO slots |
| `VIRT_MEM` | `0x40000000` | Guest RAM (`mach-virt.ram`) |

<!-- notes:
One table feeds QEMU's MMIO mapping calls *and* its generated DTB/ACPI tables so guest Linux never disagrees with QEMU about where peripherals live.
-->

---

<!-- section: 3.2 Board Assembly -->
## Inside `machvirt_init()` — Assembling the Motherboard

```mermaid
flowchart LR
    M["machvirt_init()\nhw/arm/virt.c:2891"] --> CPU["1. vCPUs"]
    CPU --> RAM["2. Guest RAM"]
    RAM --> GIC["3. create_gic()\nline 1478"]
    GIC --> UART["4. create_uart()\nline 1512"]
    UART --> VIO["5. create_virtio_devices()\nline 1721"]
    VIO --> BOOT["6. Firmware / Kernel / DTB"]
```

### Universal 3-Step `SysBusDevice` Pattern
1. `dev = qdev_new("pl011")`
2. Set properties (`chardev`, IRQ config, flags)
3. `sysbus_realize_and_unref(s)` -> `sysbus_mmio_map()` -> `sysbus_connect_irq()`

<!-- notes:
Whether QEMU is wiring a 4 KiB serial UART (`pl011`) or a complex GICv3 interrupt controller, the board code calls the exact same three-step pattern.
-->

---

<!-- section: 3.3 Two Views -->
## Comparing `info qom-tree` vs `info qtree`

- **`info qom-tree /machine`** -> **Software ownership tree** (`child<>` properties: containers, devices, memory regions, IRQ pins)
- **`info qtree`** -> **Hardware bus topology** (`main-system-bus` -> `virtio-mmio` -> `virtio-mmio-bus.*`)
- **Rule of thumb**: Use `qom-tree` to debug *lifetimes/properties*; use `qtree` to debug *buses/IRQs/slots*

<!-- notes:
In Lab 2.2 you will run both commands back-to-back on the exact same paused `virt` VM and compare how `virtio-mmio` appears under both views.
-->

---

<!-- section: 4. Source Map -->
## Core Source Reading Map

- [`qom/object.c:180`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c#L180) — `type_register_static()`
- [`qom/object.c:498-520`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c#L498-520) — `object_initialize_with_type()`
- [`qom/object.c:722`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c#L722) — `object_new()`
- [`qom/object.c:1397`](https://gitlab.com/qemu-project/qemu/-/blob/master/qom/object.c#L1397) — `object_property_add()`
- [`hw/core/qdev.c:265`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/core/qdev.c#L265) — `qdev_realize()`
- [`hw/core/qdev.c:500`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/core/qdev.c#L500) — `device_set_realized()`
- [`hw/arm/virt.c:174`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c#L174) — `base_memmap[]`
- [`hw/arm/virt.c:2891`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c#L2891) — `machvirt_init()`

<!-- notes:
Open the **Lab 2 Workbench** tab to check off each reading item and jump straight to upstream GitLab or your local VS Code checkout.
-->

---

<!-- section: 5-6. Lab 2 & Wrap-Up -->
## Next Steps: Lab 2, Checkpoints & Lecture 3

### Three Verified Local Labs
1. **Lab 2.1**: Introspect properties with `-M virt,help` and `-device pl011,help`
2. **Lab 2.2**: Compare `qom-list /machine`, `info qom-tree /machine`, and `info qtree`
3. **Lab 2.3**: Break on `machvirt_init`, `create_gic`, `create_uart`, and `create_virtio_devices` in `lldb`

- Complete **Q1–Q5** in the **Checkpoints** tab
- **Next Lecture (Lec 3)**: **Memory Subsystem & MMIO Dispatch** — how `sysbus_mmio_map()` builds `FlatView` snapshots

<!-- notes:
Once you understand QOM/qdev object wiring, Lecture 3 shows what actually happens when a guest CPU executes a load or store to `0x09000000` vs `0x40100000`.
-->
