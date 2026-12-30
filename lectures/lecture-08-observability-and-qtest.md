# Lecture 8: Observability, Debugging & Building Your First Custom MMIO Device + `qtest`

> **CS 290Q: QEMU Architecture & Virtualization Engineering**
> Codebase snapshot: QEMU `11.2.50` (`v11.2.0-562-ga8576ec53c`) · Core files: `hw/misc/edu.c`, `hw/misc/pvpanic-mmio.c`, `tests/qtest/`, `docs/devel/testing/qtest.rst`

---

## Learning Objectives

After completing this lecture and Lab 8, you should be able to:

1. Choose the right tool from QEMU's **observability toolkit** (HMP/QMP, tracepoints, `-d` log masks, GDB stub `-s -S`).
2. Explain how **`-accel qtest`** replaces the guest CPU with a deterministic wire protocol (`readl`, `writel`, `clock_step`) for fast, OS-free device testing.
3. Follow a complete blueprint for building a minimal custom **`SysBusDevice`** (`TypeInfo`, `MemoryRegionOps`, `Kconfig`, `meson.build`, `tests/qtest/`).
4. Drive live PL011 registers directly with `-accel qtest -qtest stdio` and execute real compiled `qtest` binaries (`arm-cpu-features`, `boot-serial-test`).
5. Navigate QEMU's upstream contribution norms (`scripts/checkpatch.pl`, mailing lists, and human-review/disclosure expectations in `docs/devel/llm-usage.rst`).

---

## 1. QEMU's Observability Toolkit

### 1.1 Choosing the Right Lens

| Tool | Best For | Overhead / intrusiveness | Example Flag / Command |
| :--- | :--- | :---: | :--- |
| **HMP / QMP** | Inspecting live state (`qtree`, `mtree`, `jit`, `iothreads`) | Zero until queried | `-monitor stdio` / `-qmp unix:...` |
| **Tracepoints** | Watching device/accel events without recompiling | Very low | `-trace pl011_write -trace hvf_data_abort` |
| **`-d` log masks** | TCG IR, disassembly, execution tracing, guest errors | Low–High | `-d in_asm,op,out_asm,exec,guest_errors` |
| **GDB stub** | Source-level debugging of guest kernel/firmware | Interactive | `-s -S` (listens on TCP `:1234`) |
| **Host `lldb` / `gdb`** | Debugging QEMU itself (C internals, breakpoints) | Interactive | `lldb -- $QEMU_BIN ...` |
| **`qtest`** | Deterministic unit testing of device MMIO & IRQs | Fast (no guest CPU!) | `-accel qtest -qtest stdio` |

---

## 2. How `qtest` Tests Devices Without Booting an OS

### 2.1 Replacing the vCPU with a Wire Protocol

Booting Linux just to verify that a 4-register MMIO device handles reads, writes, and IRQs wastes seconds and introduces nondeterminism. **`-accel qtest`** replaces the CPU execution loop with a simple text protocol spoken over a socket or `stdio`:

```mermaid
flowchart LR
    T["Test Harness\n(C qtest / stdio)"] -- "readl 0x09000018\nwritel 0x09000000 0x48" --> Q["QEMU (-accel qtest)"]
    Q --> FV["flatview_translate()"]
    FV --> OPS["Device MemoryRegionOps\n(pl011_read / pl011_write)"]
    OPS -- "OK 0x0000000000000090" --> T
```

- **Important rule**: Just like `-nographic` + `-monitor stdio`, never combine `-qtest stdio` with `-serial stdio` — use `-serial none -monitor none`.
- Real CI suites under `tests/qtest/` (like [`tests/qtest/arm-cpu-features.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/tests/qtest/arm-cpu-features.c) and [`tests/qtest/boot-serial-test.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/tests/qtest/boot-serial-test.c)) spawn QEMU via a Unix socket and assert register values, QMP outputs, and serial bytes deterministically!

---

## 3. Blueprint: Writing Your First Custom MMIO `SysBusDevice`

Studying [`hw/misc/edu.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/misc/edu.c#L195) (teaching PCI device), [`hw/misc/pvpanic-mmio.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/misc/pvpanic-mmio.c) (minimal MMIO device), and [`hw/misc/unimp.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/misc/unimp.c) reveals a concise 5-part skeleton for adding a custom `my-reg` device:

```c
/* Minimal sketch of hw/misc/my-reg.c (conceptual blueprint) */
typedef struct MyRegState {
    SysBusDevice parent_obj;
    MemoryRegion iomem;
    uint32_t value;
    qemu_irq irq;
} MyRegState;

static uint64_t my_reg_read(void *opaque, hwaddr addr, unsigned size)
{
    MyRegState *s = opaque;
    return (addr == 0) ? s->value : 0;
}

static void my_reg_write(void *opaque, hwaddr addr, uint64_t val, unsigned size)
{
    MyRegState *s = opaque;
    if (addr == 0) {
        s->value = val;
        qemu_set_irq(s->irq, (val & 1) != 0);
    }
}

static const MemoryRegionOps my_reg_ops = {
    .read = my_reg_read,
    .write = my_reg_write,
    .endianness = DEVICE_LITTLE_ENDIAN,
    .impl = { .min_access_size = 4, .max_access_size = 4 },
};
```

To wire it into QEMU:
1. Register `TypeInfo` with `.parent = TYPE_SYS_BUS_DEVICE`, `.instance_init` (call `memory_region_init_io()` + `sysbus_init_mmio()` + `sysbus_init_irq()`).
2. Add Kconfig symbol (`hw/misc/Kconfig`) and build entry (`hw/misc/meson.build`).
3. Map it onto a board (or create a tiny test machine / use `-device` if user-creatable).
4. Add a `tests/qtest/my-reg-test.c` test calling `qtest_writel()` / `qtest_readl()` and checking `qtest_get_irq()`.

### Upstream Contribution Note
If you ever submit patches to upstream QEMU:
- Run `scripts/checkpatch.pl` on C patches and keep commits focused and bisectable.
- Respect QEMU's human-to-human review rules and AI disclosure policy documented in [`docs/devel/llm-usage.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/llm-usage.rst) — human authors must understand alternatives, write commit messages/cover letters themselves, and disclose tool assistance appropriately.

---

## 4. Required Reading

### 4.1 Local Source Reading List

- [`hw/misc/edu.c:195-243`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/misc/edu.c#L195-243) — `edu_mmio_read()` and `edu_mmio_write()` educational reference device.
- [`hw/misc/pvpanic-mmio.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/misc/pvpanic-mmio.c) — Minimal real-world `SysBusDevice` MMIO peripheral.
- [`hw/misc/unimp.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/misc/unimp.c) — Unimplemented-device stub logging `LOG_UNIMP` accesses.
- [`tests/qtest/arm-cpu-features.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/tests/qtest/arm-cpu-features.c) — Real ARM64 QMP + `qtest` test suite.
- [`tests/qtest/boot-serial-test.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/tests/qtest/boot-serial-test.c) — Automated boot-to-serial verification test.
- [`docs/devel/testing/qtest.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/testing/qtest.rst) — Official `qtest` protocol and harness documentation.
- [`docs/devel/tracing.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/tracing.rst) — Adding and enabling trace events.
- [`docs/system/gdb.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/system/gdb.rst) — Debugging guests with QEMU's GDB stub.

### 4.2 Theory & Official References

- Upstream QEMU contribution & review policy: [`docs/devel/llm-usage.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/llm-usage.rst) — Mandatory reading before contributing agent-assisted patches upstream.
- Full QEMU test suite guide: [`docs/devel/testing/main.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/testing/main.rst) — Unit, `qtest`, functional, and TCG tests.

---

## 5. Hands-on Lab 8 (Interactive `qtest` & Compiled Test Suites)

```bash
export QEMU_REPO=/path/to/your/qemu
export QEMU_BIN="$QEMU_REPO/build/qemu-system-aarch64"
```

### Lab 8.1: Drive PL011 MMIO Registers Directly via `-accel qtest`

```bash
printf "readl 0x09000018\nwritel 0x09000000 0x48\nwritel 0x09000000 0x69\n" | \
  $QEMU_BIN -M virt -accel qtest -qtest stdio \
  -display none -serial none -monitor none \
  -trace pl011_read -trace pl011_write
```

**Expected verified output**:
```text
[R] readl 0x09000018
pl011_read addr 0x018 value 0x00000090 reg FR
OK 0x0000000000000090
[R] writel 0x09000000 0x48
pl011_write addr 0x000 value 0x00000048 reg DR
OK
[R] writel 0x09000000 0x69
pl011_write addr 0x000 value 0x00000069 reg DR
OK
```

(`0x90` = `0x80` TXFE + `0x10` RXFE — both TX and RX FIFOs empty!)

---

### Lab 8.2: Run Compiled ARM64 `qtest` Suites

```bash
QTEST_QEMU_BINARY="$QEMU_BIN" "$QEMU_REPO/build/tests/qtest/arm-cpu-features"
QTEST_QEMU_BINARY="$QEMU_BIN" "$QEMU_REPO/build/tests/qtest/boot-serial-test" -m quick
```

Both suites complete in under a second and output standard TAP v14 results (`ok 1`, `ok 2`, `ok 3`).

---

### Lab 8.3: Plan Your Own Minimal `SysBusDevice` + `qtest`

Before jumping into the Capstone, read [`hw/misc/pvpanic-mmio.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/misc/pvpanic-mmio.c) and verify how it implements:
1. `TypeInfo` registration (`type_init()`)
2. `memory_region_init_io()` + `sysbus_init_mmio()`
3. `MemoryRegionOps` (`.read`, `.write`, `.endianness`, `.impl`)

---

## 6. Recitation / Checkpoints

### Q1. Why can `-accel qtest` test a device deterministically without needing any guest kernel or firmware?

<details>
<summary>Show reference answer</summary>

`qtest` disables CPU instruction execution entirely and replaces it with a synchronous RPC protocol (`readl`, `writel`, `clock_step`) directly calling `address_space_rw()` -> `flatview_translate()` -> `MemoryRegionOps`. Tests control exact register access order and virtual clock ticks with zero boot time or scheduling flakiness.

</details>

### Q2. In Lab 8.1, why did we pass `-serial none -monitor none` alongside `-qtest stdio`?

<details>
<summary>Show reference answer</summary>

Just like `-nographic` + `-monitor stdio` in Lecture 1, QEMU forbids binding multiple character devices (`qtest` and `serial`) to `stdio` simultaneously and exits with `cannot use stdio by multiple character devices`.

</details>

### Q3. Why does `my_reg_ops` specify `.impl = { .min_access_size = 4, .max_access_size = 4 }`?

<details>
<summary>Show reference answer</summary>

It tells QEMU's memory dispatcher (`memory_region_dispatch_read/write`) that the C callback only expects 4-byte aligned accesses. If a guest performs a 1-byte or 2-byte access, QEMU handles splitting/merging/shifting automatically instead of forcing every device callback to duplicate byte-masking logic.

</details>

### Q4. In Lab 8.1, what does `PL011 FR` returning `0x90` indicate?

<details>
<summary>Show reference answer</summary>

In the ARM PrimeCell PL011 Flag Register (`offset 0x018`), bit 7 (`0x80`) is `TXFE` (Transmit FIFO Empty) and bit 4 (`0x10`) is `RXFE` (Receive FIFO Empty). `0x80 | 0x10 = 0x90` confirms both FIFOs are empty right after reset.

</details>

---

## Course Complete -> Unlock the Capstone!

Congratulations on completing Lectures 1–8! All 7 prerequisites for the **Capstone Case Study: Virtualizing "Pixel Phone + Pixel Buds"** are now unlocked — open the **Capstone** tab in the portal to synthesize Cuttlefish (`crosvm` / QEMU), `virtio-bt`, `RootCanal`, `Bumble`, QEMU TCG Cortex-M / Renode, and real-time audio clock drift!
