# Lecture 7: Devices, Interrupts (GIC/IRQ), VirtIO & IOThread Concurrency

> **CS 290Q: QEMU Architecture & Virtualization Engineering**
> Codebase snapshot: QEMU `11.2.50` (`v11.2.0-562-ga8576ec53c`) · Core files: `hw/char/pl011.c`, `hw/intc/arm_gicv3.c`, `hw/virtio/`, `iothread.c`

---

## Learning Objectives

After completing this lecture and Lab 7, you should be able to:

1. Walk through a complete emulated device model (`PL011` UART): MMIO callbacks, FIFO state, and raising interrupts via `qemu_set_irq()` -> **`gicv3_set_irq()`**.
2. Explain why **VirtIO** replaces legacy emulated hardware with paravirtualized shared-memory **Split Virtqueues** (Descriptor Table, Avail Ring, Used Ring).
3. Contrast VirtIO transports (**`virtio-mmio`** vs **`virtio-pci`**) — setting up `virtio-bt` in the Capstone!
4. Explain how **`IOThread`**, **`AioContext`**, and `ioeventfd` / `irqfd` offload high-throughput I/O away from the **BQL**.

---

## 1. Anatomy of a Classic Emulated Device: PL011 + GICv3

### 1.1 From Guest Store to Interrupt Delivery

Every QEMU device model is a small state machine wired to three host/guest edges:

- **Guest register access** (`MemoryRegionOps`): [`pl011_read()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/char/pl011.c#L287) and [`pl011_write()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/char/pl011.c#L433).
- **Host backend**: `Chardev` (`qemu_chr_fe_write_all()` on TX; `pl011_receive()` callback on RX).
- **Interrupt line (`qemu_irq`)**: [`pl011_update()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/char/pl011.c#L132) computes masked interrupt status and calls `qemu_set_irq(s->irq[i], level)`.

Because `machvirt_init()` wired that `qemu_irq` straight into GICv3 during Lecture 2, calling `qemu_set_irq()` synchronously invokes [`gicv3_set_irq()`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/intc/arm_gicv3.c#L373), which marks the SPI pending and notifies the target vCPU thread to inject an IRQ!

---

## 2. VirtIO: Paravirtualized Shared-Memory Rings

### 2.1 Why Not Emulate Real PCI Hardware Forever?

Emulating legacy hardware (IDE, e1000, RTL8139) forces dozens of tiny MMIO register exits per I/O operation. **VirtIO** is a standardized, OS-aware contract built around **shared guest RAM ring buffers** (**Split Virtqueues**):

```mermaid
flowchart LR
    DRV["Guest Driver\n(virtio-blk / virtio-net / virtio-bt)"] --> DESC["1. Write buffer descriptors\ninto Descriptor Table"]
    DESC --> AVAIL["2. Publish head index\nin Avail Ring"]
    AVAIL --> KICK["3. Doorbell kick\n(virtio_queue_notify / ioeventfd)"]
    KICK --> POP["QEMU Backend:\nvirtqueue_pop() (virtio.c:2037)"]
    POP --> IO["Perform host I/O\n(disk / socket / RootCanal)"]
    IO --> PUSH["virtqueue_push() (virtio.c:1207)\nWrite Used Ring"]
    PUSH --> IRQ["Inject IRQ\n(virtio_notify / irqfd)"]
    IRQ --> DRV
```

### 2.2 Transport Independence: `virtio-mmio` vs `virtio-pci`

- **Device core** (`hw/virtio/virtio.c`, `hw/block/virtio-blk.c`): speaks Virtqueues, independent of the bus.
- **Transport layer**:
  - **`virtio-mmio`** ([`hw/virtio/virtio-mmio.c:85`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/virtio/virtio-mmio.c#L85), [`line 244`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/virtio/virtio-mmio.c#L244)): simple fixed MMIO slots (`0x0a000000` on ARM `virt`; also used by `Firecracker`).
  - **`virtio-pci`**: discoverable PCIe functions with MSI-X interrupts, used heavily in cloud VMs and Cuttlefish.
  - Because `virtio-bt` uses the exact same Virtqueue contract, this unlocks the **Pixel Phone + Pixel Buds Capstone** right after Lecture 7!

---

## 3. Scaling Past the BQL: `IOThread` & `AioContext`

Remember Lecture 1's Q3: if heavy storage or network callbacks run inside `qemu_main`'s event loop, they **hold the BQL** and stall Monitor, timers, and every exiting vCPU.

QEMU breaks that bottleneck with three cooperating primitives:

1. **`IOThread`** ([`iothread.c:29`](https://gitlab.com/qemu-project/qemu/-/blob/master/iothread.c#L29)): Dedicated host thread running its own private event loop (`aio_poll()`), **never taking the BQL** in the I/O fast path!
2. **`AioContext`** ([`util/async.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/util/async.c)): Per-thread container for FDs, timers, Bottom Halves (BH), and adaptive busy-polling (`poll-max-ns=32768`, `poll-grow=2`).
3. **`ioeventfd` / `irqfd`** (on KVM): Guest doorbell writes wake the `IOThread` directly inside the kernel without exiting into `qemu_main` or contending on the BQL.

---

## 4. Required Reading

### 4.1 Local Source Reading List

- [`hw/char/pl011.c:132`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/char/pl011.c#L132) — `pl011_update()` driving `qemu_set_irq()` lines from masked status.
- [`hw/char/pl011.c:287-433`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/char/pl011.c#L287-433) — `pl011_read()` and `pl011_write()` register dispatch.
- [`hw/intc/arm_gicv3.c:373`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/intc/arm_gicv3.c#L373) — `gicv3_set_irq()` receiving device interrupt transitions.
- [`hw/virtio/virtio.c:1207`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/virtio/virtio.c#L1207) — `virtqueue_push()` returning completed buffers in the Used Ring.
- [`hw/virtio/virtio.c:2037`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/virtio/virtio.c#L2037) — `virtqueue_pop()` consuming guest requests from the Avail Ring.
- [`hw/virtio/virtio.c:2530`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/virtio/virtio.c#L2530) — `virtio_queue_notify()` handling guest queue kicks.
- [`hw/virtio/virtio-mmio.c:85-244`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/virtio/virtio-mmio.c#L85-244) — `virtio_mmio_read()` and `virtio_mmio_write()` transport callbacks.
- [`hw/block/virtio-blk.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/block/virtio-blk.c) — Reference high-throughput VirtIO block device implementation.
- [`iothread.c:29`](https://gitlab.com/qemu-project/qemu/-/blob/master/iothread.c#L29) — `iothread_run()` running a dedicated BQL-free `AioContext` loop.

### 4.2 Theory & Official References

- VirtIO backends guide: [`docs/devel/virtio-backends.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/virtio-backends.rst) — Device types, vhost, and vhost-user architecture.
- Multiple IOThreads & concurrency: [`docs/devel/multiple-iothreads.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/multiple-iothreads.rst) — `AioContext` locking and BQL separation rules.

---

## 5. Hands-on Lab 7 (IRQs, VirtIO Buses & IOThreads)

```bash
export QEMU_REPO=/path/to/your/qemu
export QEMU_BIN="$QEMU_REPO/build/qemu-system-aarch64"
```

### Lab 7.1: Spawn and Inspect a Dedicated `IOThread`

```bash
$QEMU_BIN -M virt -accel tcg -cpu cortex-a57 \
  -object iothread,id=io0 \
  -display none -serial none -monitor stdio -S
```

Run:

```text
info iothreads
info qtree
quit
```

**Expected verified output for `info iothreads`**:
```text
io0:
  thread_id=<host_tid>
  poll-max-ns=32768
  poll-grow=2
  poll-shrink=2
  poll-weight=3
  aio-max-batch=0
```

Notice `io0` already has its own host `thread_id` and adaptive busy-polling parameters (`poll-max-ns=32768`), ready to service VirtIO devices without touching the BQL.

---

### Lab 7.2: Trace `pl011_write` & `pl011_irq_state` Together

```bash
$QEMU_BIN -M virt -accel tcg -cpu cortex-a57 \
  -display none -serial stdio -monitor none -no-reboot \
  -device loader,addr=0x40100000,data=0xd2a12001,data-len=4 \
  -device loader,addr=0x40100004,data=0x52800822,data-len=4 \
  -device loader,addr=0x40100008,data=0xb9000022,data-len=4 \
  -device loader,addr=0x4010000c,data=0x52800142,data-len=4 \
  -device loader,addr=0x40100010,data=0xb9000022,data-len=4 \
  -device loader,addr=0x40100014,data=0xd2800100,data-len=4 \
  -device loader,addr=0x40100018,data=0xf2b08000,data-len=4 \
  -device loader,addr=0x4010001c,data=0xd4000002,data-len=4 \
  -device loader,addr=0x40100000,cpu-num=0 \
  -trace pl011_write -trace pl011_irq_state
```

Notice whether writing `DR` changes `pl011_irq_state` (with interrupts masked in bare-metal reset state, the raw TX FIFO stays empty after flushing synchronously to stdio!).

---

### Lab 7.3: Inspect `virtio-mmio` Slots & IRQ Wiring

Inside Lab 7.1's Monitor, inspect the 32 `virtio-mmio` slots in `info qtree`:
- Each slot shows `gpio-out "sysbus-irq" 1`, `ioeventfd = true`, and a unique 512-byte MMIO window (`0x0a000000`..`0x0a003fff`).
- Notice how `ioeventfd = true` is already enabled by default!

---

## 6. Recitation / Checkpoints

### Q1. Why does VirtIO require far fewer VMExits per I/O than emulating a legacy IDE disk controller?

<details>
<summary>Show reference answer</summary>

Legacy controllers require individual MMIO/PIO exits to program command registers, cylinder/sector counters, status polling, and byte/word transfers. VirtIO lets the guest batch many scatter-gather requests in shared-memory rings (Descriptor Table + Avail Ring) and notify the host once with a single doorbell kick — or even zero stalls using `ioeventfd` + adaptive polling.

</details>

### Q2. In Split Virtqueues, who writes the **Avail Ring** and who writes the **Used Ring**?

<details>
<summary>Show reference answer</summary>

The **guest driver** produces descriptors and writes indices to the **Avail Ring**. The **host device backend** (QEMU) pops descriptors via `virtqueue_pop()`, performs the I/O, and writes completions into the **Used Ring** via `virtqueue_push()`. Single-writer ownership per ring avoids lock contention!

</details>

### Q3. What problem do `IOThread` and `AioContext` solve compared to running VirtIO disk I/O in `qemu_main`?

<details>
<summary>Show reference answer</summary>

`qemu_main` holds the BQL during callback dispatch (Lecture 1). Heavy disk/network I/O in `qemu_main` blocks timers, Monitor/QMP, and MMIO-exiting vCPUs. Moving the backend onto a dedicated `IOThread` lets it poll `AioContext` completely outside the BQL, isolating data-plane throughput from control-plane latency.

</details>

### Q4. Why is `virtio-mmio` vs `virtio-pci` called a *transport split*, and how does that help systems like Android Cuttlefish?

<details>
<summary>Show reference answer</summary>

The device protocol (`virtio-blk`, `virtio-net`, `virtio-bt`, `virtio-gpu`) only depends on Virtqueues and feature bits. Separating transport lets the exact same guest driver and host backend run on minimal `virtio-mmio` boards (like `Firecracker`) or full PCIe boards (like ARM `virt` and Cuttlefish).

</details>

---

## Next Lecture Preview

**Lecture 8: Observability, Debugging & Building Your First Custom MMIO Device + `qtest`**
You have now completed all prerequisites (Lectures 1–7) for the **Capstone Case Study**! In Lecture 8, we tie everything together by driving PL011 registers directly with **`-accel qtest`**, running compiled `qtest` suites, and walking through a minimal custom `SysBusDevice` blueprint.
