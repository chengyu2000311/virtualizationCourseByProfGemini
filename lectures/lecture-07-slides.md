<!-- section: Cover & Objectives -->
# Lecture 7: Devices, IRQs, VirtIO & IOThreads

**CS 290Q · QEMU Architecture & Virtualization Engineering**

- Core files: [`hw/char/pl011.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/char/pl011.c#L132) · [`hw/intc/arm_gicv3.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/intc/arm_gicv3.c#L373) · [`hw/virtio/virtio.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/virtio/virtio.c#L2037) · [`iothread.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/iothread.c#L29)

### Four Core Objectives
1. Trace a classic device end-to-end: `pl011_write()` -> `pl011_update()` -> **`gicv3_set_irq()`**
2. Explain **Split Virtqueues** (Descriptor Table, Avail Ring, Used Ring)
3. Contrast VirtIO transports (**`virtio-mmio`** vs **`virtio-pci`**) — sets up `virtio-bt`!
4. Explain how **`IOThread` + `AioContext` + `ioeventfd`** scale I/O outside the **BQL**

<!-- notes:
Finishing Lecture 7 unlocks the **Pixel Phone + Pixel Buds Capstone**! Every concept in that case study (`virtio-bt`, `RootCanal`, BQL audio jitter, `IOThread`, TCG vs KVM) is now in your toolkit.
-->

---

<!-- section: 1. PL011 + GICv3 -->
## Classic Emulated Device Anatomy: PL011 -> GICv3

Every emulated device connects three edges:
1. **Guest MMIO (`MemoryRegionOps`)**: [`pl011_read()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/char/pl011.c#L287) / [`pl011_write()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/char/pl011.c#L433)
2. **Host backend (`Chardev`)**: `qemu_chr_fe_write_all()` (TX) / `pl011_receive()` (RX)
3. **Interrupt line (`qemu_irq`)**: [`pl011_update()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/char/pl011.c#L132) -> `qemu_set_irq()` -> [`gicv3_set_irq()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/intc/arm_gicv3.c#L373)

<!-- notes:
Notice how clean the wiring is: PL011 knows nothing about GICv3! It only raises/lowers its opaque `qemu_irq` pin, and `machvirt_init()` wired that pin to GICv3 in Lecture 2.
-->

---

<!-- section: 2. Interactive VirtIO -->
<!-- widget: virtio -->
## Interactive Flow: Split Virtqueue & IOThread Kick

Step through the **5 stages** from guest driver submission (`Avail Ring`) -> `ioeventfd` -> `IOThread` `virtqueue_pop()` -> host I/O -> `virtqueue_push()` (`Used Ring`) -> IRQ.

<!-- notes:
Single-writer ownership is the secret sauce of VirtIO: the guest owns **Avail**, QEMU owns **Used**, so descriptors fly across shared guest RAM with minimal locking and far fewer VMExits than legacy IDE/e1000 registers.
-->

---

<!-- section: 2.2 Transports -->
## VirtIO Transport Split: `virtio-mmio` vs `virtio-pci`

| Transport | Discovery | Interrupts | Common Users |
| :--- | :--- | :--- | :--- |
| **`virtio-mmio`** | Fixed addresses in DTB (`0x0a000000`) | Wired SPI lines | ARM `virt`, `Firecracker` |
| **`virtio-pci`** | PCIe ECAM enumeration | MSI / MSI-X | Cloud VMs, Cuttlefish |

- Same device core (`virtio-blk`, `virtio-net`, **`virtio-bt`**!) runs over either transport
- Inspect live slots with `info qtree` (`ioeventfd = true` enabled by default!)

<!-- notes:
Because `virtio-bt` uses the exact same Virtqueue contract to pass HCI packets to host `RootCanal`, you now have the missing piece needed for the Capstone Case Study.
-->

---

<!-- section: 3. IOThreads -->
## Scaling Past the BQL: `IOThread` & `AioContext`

- **`IOThread`** ([`iothread.c:29`](https://gitlab.com/qemu-project/qemu/-/blob/master/iothread.c#L29)): dedicated host thread running `aio_poll()` **outside the BQL**
- **`AioContext`** ([`util/async.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/util/async.c)): owns FDs, timers, BHs, and adaptive busy-polling (`poll-max-ns=32768`)
- **`ioeventfd` / `irqfd`** (KVM): wakes `IOThread` directly from kernel without entering `qemu_main`

<!-- notes:
This directly solves the 500 ms BQL blocking disaster we analyzed in Lecture 1 Checkpoint Q3!
-->

---

<!-- section: 4. Source Map -->
## Core Source Reading Map

- [`hw/char/pl011.c:132-433`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/char/pl011.c#L132-433) — `pl011_update()`, `read()`, `write()`
- [`hw/intc/arm_gicv3.c:373`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/intc/arm_gicv3.c#L373) — `gicv3_set_irq()`
- [`hw/virtio/virtio.c:1207`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/virtio/virtio.c#L1207) — `virtqueue_push()`
- [`hw/virtio/virtio.c:2037`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/virtio/virtio.c#L2037) — `virtqueue_pop()`
- [`hw/virtio/virtio.c:2530`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/virtio/virtio.c#L2530) — `virtio_queue_notify()`
- [`hw/virtio/virtio-mmio.c:85-244`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/virtio/virtio-mmio.c#L85-244) — `virtio-mmio` transport
- [`iothread.c:29`](https://gitlab.com/qemu-project/qemu/-/blob/master/iothread.c#L29) — `iothread_run()`

<!-- notes:
See `docs/devel/virtio-backends.rst` and `docs/devel/multiple-iothreads.rst` for full locking rules.
-->

---

<!-- section: 5-6. Lab 7 & Wrap-Up -->
## Next Steps: Lab 7, Capstone Unlocked & Lecture 8

1. **Lab 7.1**: Run with `-object iothread,id=io0` and inspect `info iothreads`
2. **Lab 7.2**: Trace `pl011_write` + `pl011_irq_state` on the 8-instruction payload
3. **Lab 7.3**: Inspect `virtio-mmio` IRQ lines and `ioeventfd = true` in `info qtree`

- **Milestone**: All prerequisites for the **Pixel Phone + Pixel Buds Capstone** are now satisfied!
- **Next Lecture (Lec 8)**: **Observability, Custom MMIO Device Blueprint & `qtest`**

<!-- notes:
Take a moment to appreciate how far you've come — after Lecture 7, every single layer of QEMU's runtime architecture (boot, QOM, memory, TCG, HVF/KVM, devices, VirtIO, IOThreads) is connected!
-->
