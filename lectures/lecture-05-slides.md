<!-- section: Cover & Objectives -->
# Lecture 5: TCG Backend, SoftMMU & MTTCG

**CS 290Q · QEMU Architecture & Virtualization Engineering**

- Core files: [`tcg/tcg.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/tcg/tcg.c#L6606) · [`accel/tcg/cpu-exec.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cpu-exec.c#L943) · [`accel/tcg/cputlb.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cputlb.c#L1198)

### Four Core Objectives
1. Trace `tcg_gen_code()` -> host `arm64` code cache emission
2. Explain **`cpu_exec_loop()`**, `tb_lookup()`, and **Direct Block Chaining** (`tb_add_jump()`)
3. Contrast SoftMMU **fast path**, **TLB miss**, and **`TLB_MMIO`** slow path
4. Explain how **MTTCG** scales multi-core guests while preserving memory ordering

<!-- notes:
Lecture 4 ended with host-independent TCG IR. Lecture 5 turns that IR into real host machine code, runs it at speed via block chaining and software TLBs, and scales across multiple host CPU cores.
-->

---

<!-- section: 1.1 Backend Codegen -->
## From IR to Host Code Cache: `tcg_gen_code()`

[`tcg/tcg.c:6606`](https://gitlab.com/qemu-project/qemu/-/blob/master/tcg/tcg.c#L6606) runs a lean JIT backend:

1. **Liveness Analysis**: Determines which temporaries are still needed after each op
2. **Linear-Scan Register Allocation**: Maps TCG virtual regs -> host regs (spills to `CPUArchState`)
3. **Target Emission**: Calls [`tcg/aarch64/tcg-target.c.inc`](https://gitlab.com/qemu-project/qemu/-/blob/master/tcg/aarch64/tcg-target.c.inc) to emit native bytes into QEMU's **1 GiB code cache**

<!-- notes:
Keeping the backend linear-scan (rather than expensive LLVM graph-coloring) keeps JIT compile latency tiny during OS boot when thousands of fresh TBs are generated per second.
-->

---

<!-- section: 1.2 Execution & Chaining -->
## `cpu_exec_loop()` & Direct Block Chaining

```mermaid
flowchart TD
    L["cpu_exec_loop()\naccel/tcg/cpu-exec.c:943"] --> LU["tb_lookup() (line 230)"]
    LU -- "Miss" --> GEN["tb_gen_code() (Lec 4)"]
    GEN --> EX["cpu_tb_exec() (line 431)"]
    LU -- "Hit" --> EX
    EX --> CH{"Direct branch &\nno pending IRQ?"}
    CH -- "Yes" --> J["tb_add_jump() (line 621)\nPatch TB #A -> TB #B directly"]
    J --> L
    CH -- "No" --> L
```

- **Chaining win**: Eliminates C loop round-trips and TB hash lookups between hot blocks
- **Preemption**: `cpu_exit()` sets exit flags so chained loops return cleanly on IRQs

<!-- notes:
In tight inner loops, direct block chaining turns QEMU's interpreter/dispatcher overhead down to nearly zero — the host CPU literally jumps from translated block to translated block.
-->

---

<!-- section: 2. Interactive SoftMMU -->
<!-- widget: softmmu -->
## Interactive Visualizer: SoftMMU Fast Path vs Slow Path & Chaining

Switch between **RAM TLB Hit**, **TLB Miss**, **MMIO (`TLB_MMIO`)**, and **Block Chaining** to trace exact execution hops.

<!-- notes:
Every `qemu_ld/st` checks the inline software TLB first. Only misses (`tlb_fill_align`) or MMIO tags (`do_ld_mmio_beN` -> BQL -> `MemoryRegionOps`) pay the cost of leaving translated host code.
-->

---

<!-- section: 3. Multi-Threaded TCG -->
## MTTCG: Multi-Threaded TCG (`-accel tcg,thread=multi`)

- **1 host thread per vCPU** (vs legacy single-threaded round-robin)
- **Private software TLB** per vCPU; **shared TB code cache** with synchronized invalidation
- **Memory ordering**: emits host barriers (`dmb`) when guest ordering > host ordering (e.g. x86 guest on ARM64 host!)
- **Atomics**: maps `LDXR/STXR` and `CMPXCHG` to host atomic ops or safe exclusive helpers

<!-- notes:
In Lab 5.3 you can prove this in 5 seconds: run `-smp 4` with `thread=multi` vs `thread=single` and compare the `thread_id` column in `info cpus`.
-->

---

<!-- section: 4. Source Map -->
## Core Source Reading Map

- [`tcg/tcg.c:6606`](https://gitlab.com/qemu-project/qemu/-/blob/master/tcg/tcg.c#L6606) — `tcg_gen_code()`
- [`tcg/aarch64/tcg-target.c.inc`](https://gitlab.com/qemu-project/qemu/-/blob/master/tcg/aarch64/tcg-target.c.inc) — ARM64 host emitter
- [`accel/tcg/cpu-exec.c:230`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cpu-exec.c#L230) — `tb_lookup()`
- [`accel/tcg/cpu-exec.c:431`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cpu-exec.c#L431) — `cpu_tb_exec()`
- [`accel/tcg/cpu-exec.c:621`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cpu-exec.c#L621) — `tb_add_jump()`
- [`accel/tcg/cpu-exec.c:943`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cpu-exec.c#L943) — `cpu_exec_loop()`
- [`accel/tcg/cputlb.c:988`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cputlb.c#L988) — `tlb_set_page_full()`
- [`accel/tcg/cputlb.c:1198`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cputlb.c#L1198) — `tlb_fill_align()`
- [`accel/tcg/cputlb.c:1927`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/cputlb.c#L1927) — `do_ld_mmio_beN()`

<!-- notes:
See `docs/devel/multi-thread-tcg.rst` for full barrier and safe-work invariants.
-->

---

<!-- section: 5-6. Lab 5 & Wrap-Up -->
## Next Steps: Lab 5 & Lecture 6

1. **Lab 5.1**: Check `info jit` (1 GiB code cache, TB buckets, `TLB elided flushes`)
2. **Lab 5.2**: Run `-d exec,nochain` to trace `0x40100000` -> `0x40100008` -> `0x4010000c`
3. **Lab 5.3**: Compare `-smp 4` under `thread=multi` vs `thread=single` with `info cpus`

- Complete **Q1–Q4** in **Checkpoints**
- **Next Lecture (Lec 6)**: **HVF (macOS) vs KVM (Linux)** — native execution & live Stage-2 `EC_DATAABORT`!

<!-- notes:
We've completed the full software translation stack (TCG). Lecture 6 switches gears to hardware silicon virtualization on your Apple Silicon Mac!
-->
