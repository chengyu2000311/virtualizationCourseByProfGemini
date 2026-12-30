# Lecture 5: TCG Dynamic Binary Translation (Part 2) — Backend, SoftMMU & MTTCG

> **CS 290Q: QEMU Architecture & Virtualization Engineering**
> Codebase snapshot: QEMU `11.2.50` (`v11.2.0-562-ga8576ec53c`) · Core files: `tcg/tcg.c`, `tcg/aarch64/`, `accel/tcg/cpu-exec.c`, `accel/tcg/cputlb.c`

---

## Learning Objectives

After completing this lecture and Lab 5, you should be able to:

1. Trace how [`tcg_gen_code()`](https://gitlab.com/qemu-project/qemu/-/blob/master/tcg/tcg.c#L6606) lowers optimized TCG IR into native host machine code (`tcg/aarch64/tcg-target.c.inc`).
2. Explain **`cpu_exec_loop()`**, the TB hash table (**`tb_lookup()`**), and **Direct Block Chaining** (**`tb_add_jump()`**).
3. Trace **SoftMMU** memory accesses across the inline TLB fast path, **`tlb_fill_align()`** slow path, and **`TLB_MMIO`** dispatch (`do_ld_mmio_beN()`).
4. Explain how **MTTCG (Multi-Threaded TCG)** scales vCPUs across host cores while preserving guest memory ordering.

---

## 1. Backend Codegen & the Execution Loop

### 1.1 From TCG IR to Host Machine Code

After the frontend emits IR and the optimizer folds constants and removes dead temporaries, [`tcg_gen_code()`](https://gitlab.com/qemu-project/qemu/-/blob/master/tcg/tcg.c#L6606) executes a compact, fast JIT backend:

- **Liveness analysis**: Computes which temporaries remain live across each op.
- **Linear-scan register allocation**: Maps TCG virtual registers to host registers (spilling to the `CPUArchState` frame when needed).
- **Target emission**: Calls host-specific emitters in [`tcg/aarch64/tcg-target.c.inc`](https://gitlab.com/qemu-project/qemu/-/blob/master/tcg/aarch64/tcg-target.c.inc) (or `tcg/i386/`, `tcg/riscv/`, etc.) to write native instructions straight into the **code cache**.

### 1.2 `cpu_exec_loop()` & Direct Block Chaining

Inside [`accel/tcg/cpu-exec.c:943`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cpu-exec.c#L943), a TCG vCPU thread repeatedly looks up, executes, and chains TBs:

```mermaid
flowchart TD
    L["cpu_exec_loop()\naccel/tcg/cpu-exec.c:943"] --> LU["tb_lookup() (line 230)\nCheck TB cache / hash table"]
    LU -- "Miss" --> GEN["tb_gen_code() (Lec 4)"]
    GEN --> EX["cpu_tb_exec() (line 431)\nJump into host code cache"]
    LU -- "Hit" --> EX
    EX --> CH{"Exit via direct branch\n& no pending interrupt?"}
    CH -- "Yes" --> J["tb_add_jump() (line 621)\nPatch TB #A -> jump straight to TB #B!"]
    J --> L
    CH -- "No" --> L
```

Without **block chaining**, every single basic block would return to the C `cpu_exec_loop()`, hash the next PC, and jump back out. [`tb_add_jump()`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cpu-exec.c#L621) patches the exit jump of `TB #A` directly to the host entry point of `TB #B`! To preempt a chained loop (for an IRQ or stop request), QEMU calls `cpu_exit()` to clear the TB's exit/unlinking flag.

---

## 2. SoftMMU: Software TLB Fast Path vs Slow Path

Every guest load/store in System Mode must translate **Guest Virtual Address (GVA) -> Guest Physical Address (GPA) -> Host Virtual Address (HVA) or MMIO callback**. Walking guest page tables in C on every memory access would cripple performance.

QEMU maintains a per-vCPU, per-MMU-index **software TLB** (`CPUTLBEntry`):

1. **Fast Path (Inline Hit — ~few host instructions)**: Generated code masks the GVA, indexes the software TLB, checks the tag, and computes `hva = gva + tlb_entry.addend` — **zero C helper calls**!
2. **Slow Path — TLB Miss ([`tlb_fill_align()`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cputlb.c#L1198))**: Walks guest page tables (or raises a guest page fault), finds the backing `MemoryRegion` via `FlatView`, and caches the entry using [`tlb_set_page_full()`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cputlb.c#L988).
3. **Slow Path — `TLB_MMIO` Hit ([`do_ld_mmio_beN()`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cputlb.c#L1927))**: When the target is an MMIO region (like PL011 `0x09000000`), the TLB stores the `TLB_MMIO` flag instead of a host RAM addend. The access traps to a C helper that acquires the **BQL** and calls `memory_region_dispatch_read/write()`.

---

## 3. Multi-Threaded TCG (MTTCG)

Historically, TCG ran all vCPUs round-robin on a **single host thread** to avoid cross-core races in the code cache and guest memory ordering. Modern QEMU enables **MTTCG** (`-accel tcg,thread=multi`) when the host memory model is at least as strong as the guest (or with explicit barriers):

- Each vCPU runs its own host thread and owns a **private software TLB**.
- All vCPUs share the **TB code cache** safely using lock-free lookup + synchronized TB invalidation.
- **Memory ordering**: When a weaker-ordered guest runs on a stronger host (e.g. ARM on x86), fewer fences are needed; when a stronger guest runs on a weaker host (e.g. x86 on ARM64), TCG emits explicit `dmb` barriers.
- **Atomics**: Exclusive load/store pairs (`LDXR`/`STXR`, `CMPXCHG`) map to host atomics or safe exclusive helpers.

---

## 4. Required Reading

### 4.1 Local Source Reading List

- [`tcg/tcg.c:6606`](https://gitlab.com/qemu-project/qemu/-/blob/master/tcg/tcg.c#L6606) — `tcg_gen_code()` running liveness, register allocation, and code emission.
- [`tcg/aarch64/tcg-target.c.inc`](https://gitlab.com/qemu-project/qemu/-/blob/master/tcg/aarch64/tcg-target.c.inc) — Apple Silicon / ARM64 host backend emitters.
- [`accel/tcg/cpu-exec.c:230`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cpu-exec.c#L230) — `tb_lookup()` hot-path TB cache lookup.
- [`accel/tcg/cpu-exec.c:431`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cpu-exec.c#L431) — `cpu_tb_exec()` entering translated host code.
- [`accel/tcg/cpu-exec.c:621`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cpu-exec.c#L621) — `tb_add_jump()` direct block chaining patcher.
- [`accel/tcg/cpu-exec.c:943`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cpu-exec.c#L943) — `cpu_exec_loop()` main TCG vCPU dispatch loop.
- [`accel/tcg/cputlb.c:988`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cputlb.c#L988) — `tlb_set_page_full()` populating software TLB entries.
- [`accel/tcg/cputlb.c:1198`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cputlb.c#L1198) — `tlb_fill_align()` slow-path TLB miss handler.
- [`accel/tcg/cputlb.c:1927`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cputlb.c#L1927) — `do_ld_mmio_beN()` MMIO dispatch helper.

### 4.2 Theory & Official References

- Official MTTCG design doc: [`docs/devel/multi-thread-tcg.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/multi-thread-tcg.rst) — Memory ordering, exclusive ops, and safe-work synchronization.
- Memory loads & stores API: [`docs/devel/loads-stores.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/loads-stores.rst) — Helper semantics across TCG and device code.

---

## 5. Hands-on Lab 5 (Code Cache, Block Chaining & MTTCG)

```bash
export QEMU_REPO=/path/to/your/qemu
export QEMU_BIN="$QEMU_REPO/build/qemu-system-aarch64"
```

### Lab 5.1: Inspect TCG Code Cache & TLB Stats (`info jit`)

```bash
$QEMU_BIN -M virt -accel tcg -cpu cortex-a57 \
  -display none -serial none -monitor stdio -S
```

Run `info jit` right away, then exit:

```text
info jit
quit
```

**Verified output highlights**:
```text
Translation buffer state:
gen code size       0/1073724416
TB count            0
TB hash buckets     0/8192 (0.00% head buckets used)
Statistics:
TB flush count      0
TLB elided flushes  1024
```

Notice the massive 1 GiB default JIT code cache (`1073724416` bytes) reserved up front!

---

### Lab 5.2: Trace Execution & Disable Block Chaining (`-d exec,nochain`)

```bash
$QEMU_BIN -M virt -accel tcg -cpu cortex-a57 \
  -display none -serial none -monitor none -no-reboot \
  -device loader,addr=0x40100000,data=0xd2a12001,data-len=4 \
  -device loader,addr=0x40100004,data=0x52800822,data-len=4 \
  -device loader,addr=0x40100008,data=0xb9000022,data-len=4 \
  -device loader,addr=0x4010000c,data=0x52800142,data-len=4 \
  -device loader,addr=0x40100010,data=0xb9000022,data-len=4 \
  -device loader,addr=0x40100014,data=0xd2800100,data-len=4 \
  -device loader,addr=0x40100018,data=0xf2b08000,data-len=4 \
  -device loader,addr=0x4010001c,data=0xd4000002,data-len=4 \
  -device loader,addr=0x40100000,cpu-num=0 \
  -d exec,nochain
```

Watch the exact sequence of `Trace` lines showing execution entering `0x40100000`, exiting to `0x40100008` (our `can_do_io` re-translated single-instruction TB!), then `0x4010000c`, `0x40100010`, and `0x40100014`.

---

### Lab 5.3: Compare Multi-Threaded vs Single-Threaded TCG (`-smp 4`)

```bash
$QEMU_BIN -M virt -smp 4 -accel tcg,thread=multi -cpu cortex-a57 \
  -display none -serial none -monitor stdio -S
```

Run `info cpus` and note the **4 distinct host `thread_id` values**. Now re-run with `-accel tcg,thread=single` and compare `info cpus` — all 4 vCPUs share the **same single host `thread_id`**!

---

## 6. Recitation / Checkpoints

### Q1. How does Direct Block Chaining (`tb_add_jump()`) improve speed, and how does QEMU still interrupt a tight guest `while (1)` loop?

<details>
<summary>Show reference answer</summary>

`tb_add_jump()` patches the exit branch of `TB #A` directly to the host entry point of `TB #B`, skipping the C `cpu_exec_loop()` and `tb_lookup()` hash lookup entirely. To interrupt a chained loop (for a timer, IRQ, or stop request), QEMU sets the exit flag (`cpu->exit_request`) and unlinks/invalidates the current TB's exit check so the next iteration bounces back to C.

</details>

### Q2. Why does SoftMMU encode a special `TLB_MMIO` flag instead of caching a normal host pointer for `0x09000000`?

<details>
<summary>Show reference answer</summary>

MMIO registers have no backing host RAM bytes — every read/write must execute side-effecting C callbacks (like emitting UART characters or raising IRQs) under the BQL. Setting `TLB_MMIO` keeps the inline fast path simple (one bit test on the TLB tag) while diverting MMIO accesses into slow-path helpers like `do_ld_mmio_beN()`.

</details>

### Q3. What happens to `info jit` when a guest OS flushes its TLB or writes self-modifying code (like a guest JIT)?

<details>
<summary>Show reference answer</summary>

Self-modifying code forces QEMU to mark the guest code page read-only in SoftMMU; writing to it triggers `tb_invalidate_phys_range()`, bumping `TB invalidate count` and flushing stale host translations. Frequent guest TLB flushes bump `TLB full flushes` / `TLB partial flushes`, though QEMU optimizes redundant ones (`TLB elided flushes`).

</details>

### Q4. Why is MTTCG trickier when emulating a strongly ordered guest (x86_64) on a weakly ordered host (Apple Silicon `arm64`)?

<details>
<summary>Show reference answer</summary>

x86 TSO forbids most load-load, store-store, and load-store reorderings that ARM64 hardware allows freely. Without injecting explicit host memory barriers (`dmb`) into translated x86 memory ops, lock-free algorithms inside the x86 guest can silently break on ARM64 silicon.

</details>

---

## Next Lecture Preview

**Lecture 6: Hardware-Assisted Virtualization — HVF (macOS) vs KVM (Linux)**
We are leaving pure software translation behind! Using the exact same 8-instruction bare-metal payload, we will switch to `-accel hvf -cpu host`, trigger a **real Apple Silicon Stage-2 `EC_DATAABORT`**, decode every syndrome bitfield live, and compare HVF side-by-side with Linux KVM.
