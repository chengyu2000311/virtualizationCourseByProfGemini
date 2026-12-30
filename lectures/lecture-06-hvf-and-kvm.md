# Lecture 6: Hardware-Assisted Virtualization — HVF (macOS) vs KVM (Linux)

> **CS 290Q: QEMU Architecture & Virtualization Engineering**
> Codebase snapshot: QEMU `11.2.50` (`v11.2.0-562-ga8576ec53c`) · Core files: `accel/hvf/`, `target/arm/hvf/hvf.c`, `accel/kvm/kvm-all.c`, `target/arm/kvm.c`

---

## Learning Objectives

After completing this lecture and Lab 6, you should be able to:

1. Explain how QEMU's `MemoryListener` maps guest RAM into **HVF** (`hv_vm_map()`) vs **KVM** (`KVM_SET_USER_MEMORY_REGION`).
2. Compare the vCPU execution loops: **`hv_vcpu_run()`** on macOS vs **`ioctl(KVM_RUN)`** on Linux, including BQL drop/re-acquire boundaries.
3. Decode every field of an ARMv8 Stage-2 **`EC_DATAABORT`** exit syndrome (`va`, `pa`, `isv`, `iswrite`, `s1ptw`, `len`, `srt`) and permanently close **Lab 1.2's mystery**.
4. Contrast architectural tradeoffs between HVF (userspace framework) and KVM (Linux kernel module + in-kernel GIC).

---

## 1. Registering Guest Physical Memory (Closing Lab 1.2's Mystery)

### 1.1 `MemoryListener` -> Stage-2 / EPT Page Tables

Both HVF and KVM hook into Lecture 3's `FlatView` updates via a `MemoryListener`:

- **HVF (macOS)**: [`hvf_set_phys_mem()`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/hvf/hvf-all.c#L92) calls [`hv_vm_map(mem, gpa, size, flags)`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/hvf/hvf-all.c#L135) for RAM/ROM/ROMD regions.
- **KVM (Linux)**: [`kvm_set_user_memory_region()`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/kvm/kvm-all.c#L383) installs guest memslots via `ioctl(kvm_fd, KVM_SET_USER_MEMORY_REGION, &mem)`.

Pure MMIO regions (`pl011` at `0x09000000`, `gicv3_dist` at `0x08000000`) are **intentionally excluded**. That guarantees guest reads/writes to guest RAM (`0x40100000`) execute at full silicon speed with zero exits, while MMIO accesses trigger a **Stage-2 Data Abort** (ARM) / **EPT violation** (x86) right back into QEMU!

---

## 2. vCPU Execution Loops: HVF vs KVM

### 2.1 Side-by-Side Architecture

```mermaid
sequenceDiagram
    participant Q as "QEMU vCPU Thread"
    participant BQL as "BQL"
    participant HW as "HVF / KVM + Physical Silicon"

    Q->>BQL: bql_unlock() before entering guest
    Q->>HW: hv_vcpu_run()  /  ioctl(KVM_RUN)
    Note over HW: Guest runs natively on Apple Silicon / x86 core
    HW->>HW: Guest executes str w2, [0x09000000]
    Note over HW: Unmapped in Stage-2 -> VMExit (EC_DATAABORT / KVM_EXIT_MMIO)
    HW-->>Q: Return exit reason + syndrome
    Q->>BQL: bql_lock()
    Q->>Q: address_space_rw() -> flatview_translate() -> pl011_write()
    Q->>BQL: bql_unlock()
    Q->>HW: Re-enter guest at next PC (pc + 4)
```

| Dimension | **HVF (macOS)** | **KVM (Linux)** |
| :--- | :--- | :--- |
| **Host boundary** | Apple `Hypervisor.framework` userspace API (backed by kernel EL2) | `/dev/kvm` Linux kernel module turning Linux into a hypervisor |
| **Enter guest** | [`hv_vcpu_run(cpu->accel->fd)`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/hvf/hvf.c#L2633) | `ioctl(cpu->kvm_fd, KVM_RUN, 0)` in [`kvm_cpu_exec()`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/kvm/kvm-all.c#L3453) |
| **MMIO exit path** | [`hvf_handle_exception()`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/hvf/hvf.c#L2349) -> [`case EC_DATAABORT`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/hvf/hvf.c#L2403) | [`case KVM_EXIT_MMIO`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/kvm/kvm-all.c#L3545) |
| **Memory mapping** | `hv_vm_map()` ([`accel/hvf/hvf-all.c:135`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/hvf/hvf-all.c#L135)) | `ioctl(KVM_SET_USER_MEMORY_REGION)` ([`accel/kvm/kvm-all.c:383`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/kvm/kvm-all.c#L383)) |
| **Interrupt controller** | Userspace GIC in QEMU (signals vCPU via HVF APIs) | Optional in-kernel `irqchip` (avoids exits for GIC/timer IRQs) |

---

## 3. Decoding a Live ARMv8 `EC_DATAABORT` Syndrome

In Lab 6.1, our exact same 8-instruction bare-metal payload runs **natively** on Apple Silicon and triggers:

```text
hvf_data_abort data abort: [va=0x0000000009000000 pa=0x0000000009000000 isv=1 iswrite=1 s1ptw=0 len=4 srt=2]
pl011_write addr 0x000 value 0x00000041 reg DR
A
```

Every single field comes directly from the hardware **ESR_EL2 (Exception Syndrome Register)**:

| Field | Value | Meaning |
| :--- | :---: | :--- |
| **`va` / `pa`** | `0x09000000` | Faulting virtual & intermediate physical address (`PL011 DR`) |
| **`isv`** | `1` | **Instruction Syndrome Valid** — hardware decoded `len`, `srt`, and `iswrite` for us (no need to decode guest opcode bytes!) |
| **`iswrite`** | `1` | Access is a **store** (`str`) |
| **`s1ptw`** | `0` | Not a Stage-1 page-table walk fault |
| **`len`** | `4` | 4-byte (32-bit) access |
| **`srt`** | `2` | Source/target register is **`x2`/`w2`** — QEMU reads `w2 = 0x41` (`'A'`) directly and passes it to `pl011_write()`! |

After dispatching `pl011_write(opaque, 0x000, 0x41, 4)`, QEMU advances the guest PC by 4 bytes (`0x40100008 -> 0x4010000c`) and calls `hv_vcpu_run()` again.

---

## 4. Required Reading

### 4.1 Local Source Reading List

- [`accel/hvf/hvf-all.c:92-135`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/hvf/hvf-all.c#L92-135) — `hvf_set_phys_mem()` calling `hv_vm_map()` on RAM/ROM regions.
- [`accel/hvf/hvf-accel-ops.c:178`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/hvf/hvf-accel-ops.c#L178) — Per-vCPU loop invoking `hvf_arch_vcpu_exec()`.
- [`target/arm/hvf/hvf.c:2349`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/hvf/hvf.c#L2349) — `hvf_handle_exception()` routing ARMv8 exit syndromes.
- [`target/arm/hvf/hvf.c:2403`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/hvf/hvf.c#L2403) — `case EC_DATAABORT` handling MMIO traps and advancing PC.
- [`target/arm/hvf/hvf.c:2608-2633`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/hvf/hvf.c#L2608-2633) — `hvf_arch_vcpu_exec()` calling `hv_vcpu_run()`.
- [`accel/kvm/kvm-all.c:383`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/kvm/kvm-all.c#L383) — `kvm_set_user_memory_region()` registering KVM memslots.
- [`accel/kvm/kvm-all.c:3453-3545`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/kvm/kvm-all.c#L3453-3545) — `kvm_cpu_exec()` and `case KVM_EXIT_MMIO`.
- [`target/arm/kvm.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/kvm.c) — ARM-specific KVM vCPU init, GIC, and register sync.

### 4.2 Theory & Official References

- Linux Kernel KVM API Docs: `Documentation/virt/kvm/api.rst` (`KVM_CREATE_VM`, `KVM_CREATE_VCPU`, `KVM_RUN`).
- IIT Bombay CS695: [Virtualization & Cloud Computing](https://www.cse.iitb.ac.in/~mythili/virtcc/) — Hardware-assisted CPU & memory virtualization lectures.

---

## 5. Hands-on Lab 6 (Catching a Live Apple Silicon Stage-2 Data Abort)

```bash
export QEMU_REPO=/path/to/your/qemu
export QEMU_BIN="$QEMU_REPO/build/qemu-system-aarch64"
```

### Lab 6.1: Run Our 8-Instruction Payload Natively Under HVF

```bash
$QEMU_BIN -M virt -accel hvf -cpu host \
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
  -trace hvf_data_abort -trace pl011_write
```

**Expected verified output**:
```text
hvf_data_abort data abort: [va=0x0000000009000000 pa=0x0000000009000000 isv=1 iswrite=1 s1ptw=0 len=4 srt=2]
pl011_write addr 0x000 value 0x00000041 reg DR
Ahvf_data_abort data abort: [va=0x0000000009000000 pa=0x0000000009000000 isv=1 iswrite=1 s1ptw=0 len=4 srt=2]
pl011_write addr 0x000 value 0x0000000a reg DR
```

---

### Lab 6.2: Combine `-trace hvf_vm_map` & `-trace hvf_exit`

Add `-trace hvf_vm_map` to the command in Lab 6.1. Verify side-by-side:
- `0x40000000` (128 MiB) **is** mapped -> executing `0x40100000`..`0x4010001c` causes **zero** instruction/data aborts!
- `0x09000000` (PL011) is **not** mapped -> `str w2, [x1]` immediately raises `hvf_data_abort`!

---

### Lab 6.3: Trace `hvf_handle_exception()` Source Side-by-Side with `kvm_cpu_exec()`

Open [`target/arm/hvf/hvf.c:2349`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/hvf/hvf.c#L2349) and [`accel/kvm/kvm-all.c:3453`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/kvm/kvm-all.c#L3453) side-by-side. Identify where each backend handles:
1. MMIO read/write exits (`EC_DATAABORT` vs `KVM_EXIT_MMIO`)
2. Hypercalls (`hvc #0` PSCI `SYSTEM_OFF`)
3. Returning to the event loop when a signal or `exit_request` arrives

---

## 6. Recitation / Checkpoints

### Q1. In Lab 6.1's `hvf_data_abort`, how did QEMU know the guest wanted to write `0x41` (`'A'`) without decoding the `0xb9000022` instruction bytes?

<details>
<summary>Show reference answer</summary>

`isv=1` (Instruction Syndrome Valid) tells QEMU that the ARMv8 hardware populated ESR_EL2 with `iswrite=1`, `len=4`, and `srt=2`. QEMU simply reads guest register `x2`/`w2` (which holds `0x41`) from the vCPU state and passes it straight to `address_space_rw()` -> `pl011_write()`.

</details>

### Q2. Why must QEMU call `bql_unlock()` right before `hv_vcpu_run()` / `ioctl(KVM_RUN)`?

<details>
<summary>Show reference answer</summary>

A guest vCPU can stay inside `hv_vcpu_run()` or `KVM_RUN` indefinitely (running user code or spinning). Holding the BQL while inside guest silicon would freeze the `qemu_main` event loop, timers, Monitor/QMP, and every other vCPU trying to access MMIO devices.

</details>

### Q3. Why is the guest PC (`0x40100008`) explicitly incremented by 4 bytes after handling `EC_DATAABORT`?

<details>
<summary>Show reference answer</summary>

On a Stage-2 Data Abort, hardware reports the faulting instruction's own PC (`0x40100008`) so a normal hypervisor could retry it after mapping a page. Because QEMU **emulated** the MMIO instruction in software instead of mapping a page, resuming at `0x40100008` would loop forever — QEMU must advance PC to `0x4010000c` before re-entering the guest.

</details>

### Q4. Why does `KVM_EXIT_MMIO` stay fast enough for light peripherals yet become a bottleneck for high-throughput disks/NICs?

<details>
<summary>Show reference answer</summary>

Every individual MMIO exit pays a full context switch (guest -> hypervisor -> QEMU userspace -> BQL lock -> callback -> back to guest). That is negligible for serial UART debugging, but disastrous for 100k+ IOPS storage or multi-gigabit networking — motivating **VirtIO shared-memory rings + `ioeventfd` + `IOThreads`** (Lecture 7)!

</details>

---

## Next Lecture Preview

**Lecture 7: Devices, Interrupts (GIC/IRQ), VirtIO & IOThread Concurrency**
We now know every way a guest triggers MMIO. Lecture 7 opens [`hw/char/pl011.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/char/pl011.c), [`hw/intc/arm_gicv3.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/intc/arm_gicv3.c), [`hw/virtio/virtio.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/virtio/virtio.c), and [`iothread.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/iothread.c) to see how devices raise interrupts and scale I/O with Virtqueues and IOThreads.
