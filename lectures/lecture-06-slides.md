<!-- section: Cover & Objectives -->
# Lecture 6: Hardware-Assisted Virtualization — HVF vs KVM

**CS 290Q · QEMU Architecture & Virtualization Engineering**

- Core files: [`accel/hvf/hvf-all.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/hvf/hvf-all.c#L92) · [`target/arm/hvf/hvf.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/hvf/hvf.c#L2349) · [`accel/kvm/kvm-all.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/kvm/kvm-all.c#L3453)

### Four Core Objectives
1. Explain how `MemoryListener` drives `hv_vm_map()` (HVF) vs `KVM_SET_USER_MEMORY_REGION` (KVM)
2. Compare **`hv_vcpu_run()`** and **`ioctl(KVM_RUN)`** exit loops & BQL handoffs
3. Decode a real Apple Silicon Stage-2 **`EC_DATAABORT`** syndrome (`isv/iswrite/len/srt`)
4. Contrast HVF (userspace framework) vs KVM (kernel module + optional in-kernel GIC)

<!-- notes:
This lecture closes the mystery from Lab 1.2 (`hvf_vm_map` omitting `pl011` and `gicv3_dist`) by executing our exact same 8-instruction bare-metal payload natively on Apple Silicon!
-->

---

<!-- section: 1. MemoryListener -->
## Closing Lab 1.2: Why RAM Maps & MMIO Traps

- **HVF (macOS)**: [`hvf_set_phys_mem()`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/hvf/hvf-all.c#L92) -> [`hv_vm_map()`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/hvf/hvf-all.c#L135)
- **KVM (Linux)**: [`kvm_set_user_memory_region()`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/kvm/kvm-all.c#L383) -> `ioctl(KVM_SET_USER_MEMORY_REGION)`
- **RAM / ROM / ROMD** -> mapped in Stage-2 / EPT (**zero exits!**)
- **MMIO (`0x08000000`, `0x09000000`)** -> intentionally **unmapped** so guest accesses fault back to QEMU

<!-- notes:
Because HVF and KVM both subscribe to QEMU's `MemoryListener`, neither accelerator needs special knowledge of individual devices — they just react to `FlatView` RAM slot additions and removals.
-->

---

<!-- section: 2. Execution Loop -->
## vCPU Exit Loop: Guest Silicon <-> QEMU Userspace

```mermaid
sequenceDiagram
    participant Q as "QEMU vCPU Thread"
    participant BQL as "BQL"
    participant HW as "HVF / KVM + Silicon"

    Q->>BQL: bql_unlock()
    Q->>HW: hv_vcpu_run() / ioctl(KVM_RUN)
    Note over HW: Native execution until str [0x09000000]
    HW-->>Q: VMExit (EC_DATAABORT / KVM_EXIT_MMIO)
    Q->>BQL: bql_lock()
    Q->>Q: flatview_translate() -> pl011_write()
    Q->>BQL: bql_unlock()
    Q->>HW: Resume at pc + 4
```

<!-- notes:
Notice the symmetry with Lecture 1's BQL sequence diagram: the vCPU thread drops the BQL right before entering silicon and grabs it briefly only when handling an exit that touches shared device state.
-->

---

<!-- section: 3. Interactive Decoder -->
<!-- widget: hvf_kvm -->
## Interactive Decoder: HVF vs KVM & Live `EC_DATAABORT` Syndrome

Inspect our real Apple Silicon trace:
`va=0x09000000 pa=0x09000000 isv=1 iswrite=1 s1ptw=0 len=4 srt=2`

<!-- notes:
Toggle between the HVF/KVM comparison and each ESR_EL2 bitfield above. Pay special attention to `isv=1` and `srt=2` — hardware hands QEMU the exact register index (`w2 = 0x41 = 'A'`) without requiring QEMU to decode guest instruction bytes!
-->

---

<!-- section: 2.1 HVF vs KVM Table -->
## HVF (macOS) vs KVM (Linux) at a Glance

| Dimension | HVF (macOS) | KVM (Linux) |
| :--- | :--- | :--- |
| **Interface** | `Hypervisor.framework` userspace API | `/dev/kvm` Linux kernel module |
| **Enter guest** | `hv_vcpu_run()` ([`hvf.c:2633`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/hvf/hvf.c#L2633)) | `ioctl(KVM_RUN)` ([`kvm-all.c:3453`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/kvm/kvm-all.c#L3453)) |
| **MMIO exit** | `EC_DATAABORT` ([`hvf.c:2403`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/hvf/hvf.c#L2403)) | `KVM_EXIT_MMIO` ([`kvm-all.c:3545`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/kvm/kvm-all.c#L3545)) |
| **GIC / IRQ chip** | Userspace GIC in QEMU | Optional in-kernel `irqchip` |

<!-- notes:
Also remember: after emulating an MMIO store, QEMU must explicitly advance PC by 4 bytes (`0x40100008 -> 0x4010000c`) or the CPU would re-fault on the exact same instruction forever.
-->

---

<!-- section: 4. Source Map -->
## Core Source Reading Map

- [`accel/hvf/hvf-all.c:92-135`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/hvf/hvf-all.c#L92-135) — `hvf_set_phys_mem()` / `hv_vm_map()`
- [`accel/hvf/hvf-accel-ops.c:178`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/hvf/hvf-accel-ops.c#L178) — vCPU loop calling `hvf_arch_vcpu_exec()`
- [`target/arm/hvf/hvf.c:2349-2403`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/hvf/hvf.c#L2349-2403) — `hvf_handle_exception()` & `EC_DATAABORT`
- [`target/arm/hvf/hvf.c:2608-2633`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/hvf/hvf.c#L2608-2633) — `hv_vcpu_run()`
- [`accel/kvm/kvm-all.c:383`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/kvm/kvm-all.c#L383) — `kvm_set_user_memory_region()`
- [`accel/kvm/kvm-all.c:3453-3545`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/kvm/kvm-all.c#L3453-3545) — `kvm_cpu_exec()` & `KVM_EXIT_MMIO`

<!-- notes:
Open **Lab 6 Workbench** to run the 8-instruction payload on real Apple Silicon hardware and capture `hvf_data_abort` live.
-->

---

<!-- section: 5-6. Lab 6 & Wrap-Up -->
## Next Steps: Lab 6 & Lecture 7

1. **Lab 6.1**: Run the 8-instruction payload with `-accel hvf -cpu host -trace hvf_data_abort -trace pl011_write`
2. **Lab 6.2**: Add `-trace hvf_vm_map` to verify RAM maps directly while PL011 aborts
3. **Lab 6.3**: Compare `target/arm/hvf/hvf.c` and `accel/kvm/kvm-all.c` side-by-side

- Complete **Q1–Q4** in **Checkpoints**
- **Next Lecture (Lec 7)**: **Devices, Interrupts (GIC/IRQ), VirtIO & IOThreads** — scaling past per-register MMIO traps!

<!-- notes:
Every MMIO exit costs a full VMExit + BQL round trip. Lecture 7 shows how VirtIO rings, `ioeventfd`, and `IOThreads` eliminate that bottleneck — and unlocks our **Pixel Phone + Pixel Buds Capstone**!
-->
