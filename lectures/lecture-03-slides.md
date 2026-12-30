<!-- section: Cover & Objectives -->
# Lecture 3: Memory Subsystem & MMIO Dispatch

**CS 290Q · QEMU Architecture & Virtualization Engineering**

- Core files: [`system/memory.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c) · [`system/physmem.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/physmem.c)

### Four Core Objectives
1. Differentiate QEMU's 6 **`MemoryRegion`** flavors and overlap priorities
2. Explain **`FlatView`**, transactions, RCU swaps, and **`MemoryListener`** hooks
3. Trace guest accesses through `flatview_translate()` -> `MemoryRegionOps`
4. Run an 8-instruction bare-metal AArch64 program that writes `'A'\n` to PL011 MMIO

<!-- notes:
Lecture 2 showed *who* creates devices and calls `sysbus_mmio_map()`. Lecture 3 shows *how* QEMU turns those nested registrations into fast flat lookups and dispatches guest loads/stores to RAM or C callbacks.
-->

---

<!-- section: 1.1 MemoryRegion Flavors -->
## Six Flavors of `MemoryRegion`

| Flavor | Backing | Guest Access Behavior |
| :--- | :--- | :--- |
| **RAM** | Host anon memory / memfd | Direct R/W (zero VMExit on HVF/KVM) |
| **ROM** | Host memory (read-only) | Direct read; writes ignored/trapped |
| **ROMD** | Host memory + `ops` | Direct read (`flash0/1`); writes trap to C ops |
| **IO (MMIO)** | `MemoryRegionOps` callbacks | Every R/W invokes device callback |
| **Container** | Grouping node | Routes to child subregions |
| **Alias** | Offset window | Forwards to another `MemoryRegion` |

- Overlapping subregions resolved by **priority** (highest wins)
- Rooted inside an **`AddressSpace`** ([`system/memory.c:3086`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L3086))

<!-- notes:
Having a unified `MemoryRegion` abstraction lets PCIe bridges, flash chips, DMA engines, RAM banks, and UARTs all compose cleanly inside the same tree.
-->

---

<!-- section: 2.1 FlatView Pipeline -->
## Flattening the Tree: Transactions, `FlatView` & RCU

```mermaid
flowchart TD
    B["memory_region_transaction_begin()\nsystem/memory.c:1141"] --> E["Batch add/del/priority edits"]
    E --> C["memory_region_transaction_commit()\nsystem/memory.c:1147"]
    C --> G["generate_memory_topology()\nline 749 -> new FlatView"]
    G --> RCU["RCU pointer swap\n(lock-free readers)"]
    RCU --> L["MemoryListener callbacks\n(HVF hv_vm_map / KVM memslots)"]
```

- **RCU safety**: Concurrent readers finish on the old immutable `FlatView`
- **`MemoryListener`**: Maps RAM into HVF/KVM; **skips pure MMIO** so accesses trap!

<!-- notes:
This closes half of Lab 1.2's mystery: `hv_vm_map()` only runs on real memory ranges. MMIO ranges are intentionally excluded from Stage-2 page tables so the CPU faults back to QEMU.
-->

---

<!-- section: 3.1 Interactive Dispatch -->
<!-- widget: memory -->
## Interactive Simulator: `FlatView` Lookup & MMIO Dispatch

Pick a Guest Physical Address (GPA) to trace how `flatview_translate()` resolves the owning region, relative offset, and HVF Stage-2 fate.

<!-- notes:
Try clicking `0x09000000` (PL011) vs `0x40100000` (Guest RAM) vs `0x99990000` (unmapped). Notice how `pl011_write` always sees offset `0x000` because `flatview_translate()` subtracts the region base.
-->

---

<!-- section: 3.2 Bare-Metal Payload -->
## Verified 8-Instruction Bare-Metal AArch64 Payload (`0x40100000`)

| Offset | Encoding | Meaning |
| :--- | :--- | :--- |
| `+0x00` | `0xd2a12001` | `mov x1, #0x09000000` (PL011 DR base) |
| `+0x04` | `0x52800822` | `mov w2, #'A'` (`0x41`) |
| `+0x08` | `0xb9000022` | `str w2, [x1]` -> **MMIO write `'A'`** |
| `+0x0c` | `0x52800142` | `mov w2, #'\n'` (`0x0a`) |
| `+0x10` | `0xb9000022` | `str w2, [x1]` -> **MMIO write `'\n'`** |
| `+0x14` | `0xd2800100` | `mov x0, #0x8` |
| `+0x18` | `0xf2b08000` | `movk x0, #0x8400, lsl #16` (PSCI `SYSTEM_OFF`) |
| `+0x1c` | `0xd4000002` | `hvc #0` -> clean VM shutdown |

> Loaded at **`0x40100000`** to avoid the DTB (`0xd00dfeed`) placed at `0x40000000`!

<!-- notes:
We will reuse this exact same self-terminating 8-instruction payload in **Lab 3.2**, **Lab 4.1 (TCG IR)**, **Lab 6.1 (HVF Data Abort)**, and **Lab 7.2 (PL011 IRQ trace)**. Memorize it — it's our Rosetta Stone for the rest of the course!
-->

---

<!-- section: 4. Source Map -->
## Core Source Reading Map

- [`include/system/memory.h`](https://gitlab.com/qemu-project/qemu/-/blob/master/include/system/memory.h) — Core structs and APIs
- [`system/memory.c:749`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L749) — `generate_memory_topology()`
- [`system/memory.c:1141-1147`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L1141-1147) — Transaction begin/commit
- [`system/memory.c:1408`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L1408) — `memory_region_dispatch_read()`
- [`system/memory.c:1458`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L1458) — `memory_region_dispatch_write()`
- [`system/memory.c:1513`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L1513) — `memory_region_init_io()`
- [`system/memory.c:3584`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L3584) — `memory_region_init_ram()`
- [`system/physmem.c:566`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/physmem.c#L566) — `flatview_translate()`

<!-- notes:
Open **Lab 3 Workbench** to run `info mtree -f`, execute the bare-metal payload, and inspect RAM vs MMIO via `xp`.
-->

---

<!-- section: 5-6. Lab 3 & Wrap-Up -->
## Next Steps: Lab 3 & Lecture 4

1. **Lab 3.1**: Compare `info mtree` (tree) vs `info mtree -f` (`FlatView`)
2. **Lab 3.2**: Run the 8-instruction bare-metal payload with `-trace pl011_write` -> prints `A`!
3. **Lab 3.3**: Inspect `0x40000000` (DTB `0xd00dfeed`) vs `0x09000018` (`pl011_read`) using `xp`

- Complete **Q1–Q5** in **Checkpoints**
- **Next Lecture (Lec 4)**: **TCG Frontend & IR** — tracing those exact 8 instructions through `-d in_asm,op`!

<!-- notes:
In Lecture 4, we'll keep the exact same 8 instructions and watch QEMU's dynamic binary translator lower them into TCG micro-ops — and catch a real `can_do_io` re-translation in the wild!
-->
