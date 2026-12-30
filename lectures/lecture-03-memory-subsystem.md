# Lecture 3: Memory Subsystem & MMIO Dispatch

> **CS 290Q: QEMU Architecture & Virtualization Engineering**
> Codebase snapshot: QEMU `11.2.50` (`v11.2.0-562-ga8576ec53c`) · Core files: `system/memory.c`, `system/physmem.c`

---

## Learning Objectives

After completing this lecture and Lab 3, you should be able to:

1. Distinguish QEMU's six **`MemoryRegion`** flavors (RAM, ROM, ROMD, IO, Container, Alias) and explain how priorities resolve overlapping subregions.
2. Trace how a hierarchical `MemoryRegion` tree compiles inside a transaction into an RCU-protected **`FlatView`** (`FlatRange[]`).
3. Explain how **`MemoryListener`** notifies accelerators (HVF/KVM) of RAM slot updates and why MMIO regions stay unmapped in Stage-2.
4. Trace a guest read/write through [`flatview_translate()`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/physmem.c#L566) and [`memory_region_dispatch_write()`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L1458).
5. Run a real 8-instruction bare-metal AArch64 program that writes `'A'\n` to PL011 MMIO (`0x09000000`) and cleanly powers off via PSCI!

---

## 1. The `MemoryRegion` Hierarchy

### 1.1 Six Flavors of `MemoryRegion`

Every byte of guest physical address space — whether backed by host DRAM, flash, or a device register bank — is represented as a [`MemoryRegion`](https://gitlab.com/qemu-project/qemu/-/blob/master/include/system/memory.h):

| Flavor | Constructor | Backing | Guest Access Behavior |
| :--- | :--- | :--- | :--- |
| **RAM** | [`memory_region_init_ram()`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L3584) | Host anonymous memory / memfd | Direct read/write (zero VMExit on HVF/KVM) |
| **ROM** | `memory_region_init_rom()` | Host memory (read-only) | Direct read; writes ignored or trapped |
| **ROMD** | `memory_region_init_rom_device()` | Host memory + `ops` | Direct read (like `virt.flash0/1`); writes trap to callbacks |
| **IO (MMIO)** | [`memory_region_init_io()`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L1513) | **`MemoryRegionOps`** callbacks | Every read/write invokes C callbacks |
| **Container** | `memory_region_init()` | None (grouping node) | Routes to child subregions |
| **Alias** | `memory_region_init_alias()` | Window onto another `MemoryRegion` | Forwards access at an offset (e.g. PCIe windows) |

### 1.2 Composing Trees with Priorities

Boards attach child regions using [`memory_region_add_subregion()`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L2532). When two subregions overlap in physical address space, the **higher priority wins** (and `memory_region_add_subregion_overlap()` makes that explicit).

An **`AddressSpace`** ([`address_space_init()`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L3086)) binds a root `MemoryRegion` (e.g. `"system"` for CPU physical memory, `"I/O"` for port I/O, or a PCI device's DMA address space).

---

## 2. Transactions, `FlatView`, RCU & `MemoryListener`

### 2.1 Why QEMU Flattens the Tree

Walking a nested tree of containers, aliases, and overlapping priorities on every guest memory access would be far too slow. Instead, QEMU compiles the tree into a sorted, non-overlapping array of **`FlatRange`** entries called a **`FlatView`**:

```mermaid
flowchart TD
    B["memory_region_transaction_begin()\nsystem/memory.c:1141"] --> E["Multiple add/del/enable/priority edits"]
    E --> C["memory_region_transaction_commit()\nsystem/memory.c:1147"]
    C --> G["generate_memory_topology()\nsystem/memory.c:749 -> new FlatView"]
    G --> RCU["RCU pointer swap\n(readers stay lock-free!)"]
    RCU --> L["Notify MemoryListener callbacks\n(HVF hv_vm_map / KVM memslots / TCG)"]
```

Batching edits inside [`memory_region_transaction_begin()`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L1141) / [`commit()`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L1147) ensures QEMU rebuilds the `FlatView` **once** rather than thrashing accelerators on every single subregion change.

### 2.2 RCU Readers & `MemoryListener`

- **Lock-free lookups**: Readers grab the current `FlatView *` under RCU. Old `FlatView` snapshots stay alive until all concurrent vCPU/DMA readers exit their RCU critical sections.
- **Accelerator integration**: Both HVF (`accel/hvf/hvf-all.c`) and KVM (`accel/kvm/kvm-all.c`) register a `MemoryListener`. When a RAM `FlatRange` appears or moves, the listener invokes `hv_vm_map()` or `ioctl(KVM_SET_USER_MEMORY_REGION)`. Pure MMIO ranges are **intentionally skipped** so guest accesses trap into QEMU!

---

## 3. Dispatching a Guest Load/Store

When a guest access cannot be served directly from host RAM (either TCG `TLB_MMIO`, HVF `EC_DATAABORT`, or `qtest`), QEMU translates and dispatches it in two hops:

1. **[`flatview_translate()`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/physmem.c#L566)**: Binary-searches the `FlatView` radix/range map for the faulting GPA, returning the matching `MemoryRegion *` and computing the **region-relative offset** `xlat = gpa - region_base`.
2. **[`memory_region_dispatch_read()`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L1408)** / **[`memory_region_dispatch_write()`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L1458)**: Validates alignment/size constraints (`impl.min_access_size`, `max_access_size`), handles endianness conversion, and calls `mr->ops->read(mr->opaque, addr, size)` or `mr->ops->write(...)`.

Example for Lab 3.2: Guest writes `0x41` (`'A'`) to GPA `0x09000000`:
- Matches `FlatRange [0x09000000, 0x09001000)` -> `pl011`.
- Computes relative offset `0x09000000 - 0x09000000 = 0x000` (`DR` register).
- Calls `pl011_write(opaque, 0x000, 0x41, 4)` -> emits `'A'` to the serial backend!

---

## 4. Required Reading

### 4.1 Local Source Reading List

- [`include/system/memory.h`](https://gitlab.com/qemu-project/qemu/-/blob/master/include/system/memory.h) — Core `MemoryRegion`, `MemoryRegionOps`, and `AddressSpace` declarations.
- [`system/memory.c:749`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L749) — `generate_memory_topology()` compiling a tree into a `FlatView`.
- [`system/memory.c:1141-1147`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L1141-1147) — `memory_region_transaction_begin()` and `commit()`.
- [`system/memory.c:1408`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L1408) — `memory_region_dispatch_read()` callback dispatch and access validation.
- [`system/memory.c:1458`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L1458) — `memory_region_dispatch_write()` callback dispatch.
- [`system/memory.c:1513`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L1513) — `memory_region_init_io()` attaching `MemoryRegionOps`.
- [`system/memory.c:2532`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L2532) — `memory_region_add_subregion()` composing the memory tree.
- [`system/memory.c:3086`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L3086) — `address_space_init()` binding a root region to an address space.
- [`system/memory.c:3584`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/memory.c#L3584) — `memory_region_init_ram()` backing guest RAM.
- [`system/physmem.c:566`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/physmem.c#L566) — `flatview_translate()` GPA lookup into `MemoryRegion` + offset.

### 4.2 Theory & Official References

- Official Memory API documentation: [`docs/devel/memory.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/memory.rst) — Region hierarchy, overlapping priorities, transactions, and dirty tracking.
- RCU lifetime invariants: [`docs/devel/rcu.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/rcu.rst) — How `FlatView` swaps stay safe without blocking readers.

---

## 5. Hands-on Lab 3 (Flattening Memory & Writing Bare-Metal MMIO)

```bash
export QEMU_REPO=/path/to/your/qemu
export QEMU_BIN="$QEMU_REPO/build/qemu-system-aarch64"
```

### Lab 3.1: Compare Hierarchy (`info mtree`) vs Flattened `FlatView` (`info mtree -f`)

```bash
$QEMU_BIN -M virt -accel tcg -cpu cortex-a57 \
  -display none -serial none -monitor stdio -S
```

Run:

```text
info mtree
info mtree -f
quit
```

**What to observe**:
1. `info mtree` shows nested containers and aliases (`pcie-mmio`, `gpex_ioport_window`, `pcie-ecam`).
2. `info mtree -f` shows the **actual `FlatView` slices** searched at runtime — every alias resolved, every overlap flattened into non-overlapping `[start - end]` ranges!

---

### Lab 3.2: Run a Self-Terminating Bare-Metal AArch64 Payload Hitting PL011 MMIO

Load 8 AArch64 instructions at `0x40100000` (above the DTB placed at `0x40000000`) that write `'A'` (`0x41`) and `'\n'` (`0x0a`) to PL011 `DR` (`0x09000000`), then power off via PSCI `SYSTEM_OFF` (`0x84000008`, `hvc #0`):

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
  -trace pl011_write
```

**Expected verified output**:
```text
pl011_write addr 0x000 value 0x00000041 reg DR
Apl011_write addr 0x000 value 0x0000000a reg DR
```

Notice `addr 0x000` — QEMU subtracted `0x09000000` inside `flatview_translate()` before calling `pl011_write()`!

---

### Lab 3.3: Inspect RAM vs MMIO Reads in Monitor (`xp`)

```bash
$QEMU_BIN -M virt -accel tcg -cpu cortex-a57 \
  -display none -serial none -monitor stdio -S \
  -device loader,addr=0x40100000,data=0xd2a12001,data-len=4 \
  -trace pl011_read
```

Run:

```text
xp /2wx 0x40000000
xp /2wx 0x40100000
xp /1wx 0x09000018
quit
```

**What to observe**:
1. `0x40000000` holds the FDT/DTB magic header (`0xedfe0dd0` little-endian = `0xd00dfeed` big-endian) — that's why Lab 3.2 puts our code at `0x40100000`!
2. `0x09000018` (`PL011 FR`) triggers `pl011_read addr 0x018 value 0x00000090 reg FR` live in stderr!

---

## 6. Recitation / Checkpoints

### Q1. Why does QEMU rebuild `FlatView` inside `memory_region_transaction_begin/commit()` instead of immediately inside `memory_region_add_subregion()`?

<details>
<summary>Show reference answer</summary>

Machine startup and PCI BAR remapping perform dozens of consecutive region additions/removals. Rebuilding the `FlatView` and invoking every `MemoryListener` (such as HVF `hv_vm_map` or KVM `KVM_SET_USER_MEMORY_REGION`) after each single edit would be slow and expose transient inconsistent layouts. Transactions batch all edits into a single atomic RCU swap.

</details>

### Q2. In `pl011_write(opaque, addr, val, size)`, why is `addr` equal to `0x000` when the guest wrote to `0x09000000`?

<details>
<summary>Show reference answer</summary>

`flatview_translate()` translates the guest physical address `0x09000000` to the owning `MemoryRegion` (`pl011`, mapped at base `0x09000000`) and subtracts the region's base address. Device callbacks always receive **region-relative offsets**, keeping device models completely relocatable across different boards and addresses.

</details>

### Q3. Why is `virt.flash0` marked `romd` in `info mtree` rather than plain `ram` or pure `i/o`?

<details>
<summary>Show reference answer</summary>

A ROM device (`romd`) allows fast direct reads/instruction fetches from host memory (just like RAM), while trapping **writes** into `MemoryRegionOps` callbacks so QEMU can emulate CFI flash command state machines (program/erase/lock) without sacrificing read speed.

</details>

### Q4. What happens to concurrent readers if `generate_memory_topology()` creates a new `FlatView` while a DMA engine or vCPU is looking up an address?

<details>
<summary>Show reference answer</summary>

`FlatView` pointers are swapped using **RCU (Read-Copy-Update)**. Existing readers finish using the immutable old snapshot without taking a mutex, and the old `FlatView` is freed asynchronously by the RCU thread only after every reader has exited its grace period.

</details>

### Q5. Why did placing our 8-instruction bare-metal payload at `0x40000000` fail in early testing (yielding `OBJD-T: d00dfeed`)?

<details>
<summary>Show reference answer</summary>

On the ARM `virt` machine, QEMU places the generated Flattened Device Tree (DTB) at the start of RAM (`0x40000000`), whose big-endian magic number is `0xd00dfeed`. Executing it as AArch64 instructions immediately raises an undefined-instruction trap! Placing our payload at `0x40100000` cleanly avoids the DTB.

</details>

---

## Next Lecture Preview

**Lecture 4: TCG Dynamic Binary Translation (Part 1) — Frontend Decoding & IR**
We will feed the exact same 8-instruction bare-metal program from Lab 3.2 into `-d in_asm,op` and trace every AArch64 instruction through [`accel/tcg/translator.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/translator.c#L155) into TCG Intermediate Representation — including the real `can_do_io` re-translation trick!
