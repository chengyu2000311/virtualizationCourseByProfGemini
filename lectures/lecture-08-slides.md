<!-- section: Cover & Objectives -->
# Lecture 8: Observability, Custom MMIO Device & `qtest`

**CS 290Q · QEMU Architecture & Virtualization Engineering**

- Core files: [`hw/misc/edu.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/misc/edu.c#L195) · [`hw/misc/pvpanic-mmio.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/misc/pvpanic-mmio.c) · [`docs/devel/testing/qtest.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/testing/qtest.rst)

### Four Core Objectives
1. Pick the right tool: **HMP/QMP**, **tracepoints**, **`-d` masks**, **GDB stub**, host **`lldb`**, **`qtest`**
2. Drive device MMIO deterministically via **`-accel qtest`** (no guest OS!)
3. Follow a minimal custom **`SysBusDevice`** blueprint (`TypeInfo` + `MemoryRegionOps` + `qtest`)
4. Review QEMU upstream contribution & AI disclosure norms (`docs/devel/llm-usage.rst`)

<!-- notes:
Lecture 8 closes the loop from "reading QEMU" to "testing and building devices inside QEMU". After this lecture, jump straight into the unlocked **Pixel Phone + Pixel Buds Capstone**!
-->

---

<!-- section: 1. Observability Matrix -->
## QEMU's Observability Toolkit

| Tool | Best For | Example |
| :--- | :--- | :--- |
| **HMP / QMP** | Live topology, JIT, IOThread snapshots | `info mtree -f`, `info qtree`, `info jit` |
| **Tracepoints** | Low-overhead event tracing | `-trace pl011_write -trace hvf_data_abort` |
| **`-d` log masks** | TCG IR, disassembly, execution logs | `-d in_asm,op,out_asm,exec` |
| **GDB stub** | Guest kernel / firmware debugging | `-s -S` (TCP `:1234`) |
| **Host `lldb`** | QEMU C internals debugging | `lldb -- $QEMU_BIN ...` |
| **`qtest`** | OS-free device MMIO/IRQ unit tests | `-accel qtest -qtest stdio` |

<!-- notes:
Knowing *which* tool to reach for saves hours: never boot a full Linux image just to check if a 32-bit device register resets to `0x90` when `qtest` answers it in 6 milliseconds!
-->

---

<!-- section: 2. How qtest Works -->
## `-accel qtest`: Testing Devices Without a Guest CPU

```mermaid
flowchart LR
    T["Test Harness\n(stdio / C qtest)"] -- "readl 0x09000018\nwritel 0x09000000 0x48" --> Q["QEMU (-accel qtest)"]
    Q --> FV["flatview_translate()"]
    FV --> OPS["MemoryRegionOps\n(pl011_read / pl011_write)"]
    OPS -- "OK 0x0000000000000090" --> T
```

- Zero boot time, zero scheduling flakiness, exact clock control (`clock_step`)
- **Pitfall**: pass `-serial none -monitor none` alongside `-qtest stdio`!

<!-- notes:
Notice the architecture: `qtest` reuses the exact same `flatview_translate()` -> `MemoryRegionOps` path that TCG and HVF use, so tests validate real QEMU memory routing and callbacks.
-->

---

<!-- section: 2.2 Interactive qtest Simulator -->
<!-- widget: qtest_dev -->
## Interactive Simulator: Custom `my-reg` & PL011 `qtest` Console

Click commands to fire deterministic `readl` / `writel` transactions and watch register state, `IRQ` level, and trace logs update live!

<!-- notes:
Play with both `PL011` (`0x09000018` returns `0x90` = `TXFE | RXFE`) and our conceptual `my-reg` peripheral (`0x0f000000` bit 0 raises `IRQ`). That mirrors Lab 8.1 and the blueprint on the next slide.
-->

---

<!-- section: 3. Custom Device Blueprint -->
## Blueprint: Minimal Custom MMIO `SysBusDevice`

```c
static uint64_t my_reg_read(void *opaque, hwaddr addr, unsigned size) {
    MyRegState *s = opaque;
    return (addr == 0) ? s->value : 0;
}

static void my_reg_write(void *opaque, hwaddr addr, uint64_t val, unsigned size) {
    MyRegState *s = opaque;
    if (addr == 0) {
        s->value = val;
        qemu_set_irq(s->irq, (val & 1) != 0);
    }
}

static const MemoryRegionOps my_reg_ops = {
    .read = my_reg_read, .write = my_reg_write,
    .endianness = DEVICE_LITTLE_ENDIAN,
    .impl = { .min_access_size = 4, .max_access_size = 4 },
};
```

1. Register `TypeInfo` (`.parent = TYPE_SYS_BUS_DEVICE`)
2. Wire `hw/misc/Kconfig` + `hw/misc/meson.build`
3. Add `tests/qtest/my-reg-test.c`

<!-- notes:
Compare this sketch directly against `hw/misc/pvpanic-mmio.c` (minimal real MMIO device) and `hw/misc/edu.c` (educational PCI device with DMA & interrupts).
-->

---

<!-- section: 4. Source Map & Upstream Norms -->
## Reading Map & Upstream Contribution Norms

- [`hw/misc/edu.c:195-243`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/misc/edu.c#L195-243) — Educational MMIO device
- [`hw/misc/pvpanic-mmio.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/misc/pvpanic-mmio.c) — Minimal `SysBusDevice`
- [`tests/qtest/arm-cpu-features.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/tests/qtest/arm-cpu-features.c) — ARM64 QMP + `qtest`
- [`tests/qtest/boot-serial-test.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/tests/qtest/boot-serial-test.c) — Boot-to-serial check
- **Upstream norms**: Run `scripts/checkpatch.pl`, keep commits small, and review [`docs/devel/llm-usage.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/llm-usage.rst) for human-review & disclosure rules!

<!-- notes:
QEMU maintainer review time is precious: before submitting any upstream patch, read `docs/devel/llm-usage.rst` and make sure all commit messages, cover letters, and design choices are genuinely yours.
-->

---

<!-- section: 5-6. Lab 8 & Capstone -->
## Finish Line: Lab 8 & the Unlocked Capstone!

1. **Lab 8.1**: Send `readl 0x09000018` / `writel 0x09000000 0x48` over `-accel qtest -qtest stdio`
2. **Lab 8.2**: Run compiled `arm-cpu-features` and `boot-serial-test -m quick`
3. **Lab 8.3**: Read `hw/misc/pvpanic-mmio.c` end-to-end

### All 8 Lectures Complete!
Jump to the unlocked **Capstone Case Study: Virtualizing "Pixel Phone + Pixel Buds"** in the sidebar!

<!-- notes:
Congratulations on finishing the full 8-lecture CS 290Q curriculum! Every piece — boot, QOM, MemoryRegions, TCG, HVF/KVM, VirtIO, IOThreads, and `qtest` — now connects together in the Capstone.
-->
