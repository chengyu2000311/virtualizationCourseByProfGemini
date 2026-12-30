<!-- section: Cover & Objectives -->
# Lecture 4: TCG Dynamic Binary Translation (Part 1) — Frontend & IR

**CS 290Q · QEMU Architecture & Virtualization Engineering**

- Core files: [`accel/tcg/translator.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/translator.c#L155) · [`accel/tcg/translate-all.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/translate-all.c#L261) · [`target/arm/tcg/`](https://gitlab.com/qemu-project/qemu/-/tree/master/target/arm/tcg)

### Four Core Objectives
1. Define **Translation Blocks (TBs)** and what terminates a TB
2. Trace `tb_gen_code()` -> `translator_loop()` (`init` / `tb_start` / `translate_insn` / `tb_stop`)
3. Read **`decodetree`** (`a64.decode`) and TCG IR (`mov_i64`, `deposit_i64`, `qemu_st_i64`)
4. Explain the real **`can_do_io` re-translation** at `0x40100008`

<!-- notes:
Using the exact same 8-instruction bare-metal payload from Lecture 3, we can now watch QEMU compile guest AArch64 bytes into host-independent TCG IR — one micro-op at a time.
-->

---

<!-- section: 1.1 Translation Blocks -->
## Why Translation Blocks (TBs)?

- **Pure interpreter**: too slow (per-instruction decode dispatch)
- **Full AOT compilation**: impossible (self-modifying code, dynamic page tables)
- **QEMU TCG**: JIT-compiles one straight-line **Translation Block (TB)** at a time

### What Terminates a TB?
- Any control-flow change (branch, call, `hvc`, `eret`)
- Guest page boundary (simplifies invalidation)
- Instruction limit (`max_insns`, or `1` for I/O re-translation)
- System register write changing execution mode

<!-- notes:
Each TB is keyed by `(pc, cs_base, flags)` so the same physical address translated under EL1 vs EL0 or different endianness/SVE state produces distinct TBs.
-->

---

<!-- section: 1.2 Frontend Pipeline -->
## Inside `tb_gen_code()` & `translator_loop()`

```mermaid
flowchart LR
    G["Guest AArch64\n(0x40100000)"] --> D["decodetree\na64.decode"]
    D --> T["translator_loop()\naccel/tcg/translator.c:155"]
    T --> IR["TCG IR Ops\n(host-independent)"]
    IR --> OPT["TCG Optimizer\n(-d op_opt)"]
    OPT --> BE["Backend (Lec 5)\ntcg_gen_code()"]
```

- **Decoupling win**: `M` frontends + `N` backends instead of `M × N` compilers
- **`decodetree`**: declarative bit-pattern specs -> generated C `trans_*()` dispatchers

<!-- notes:
Look at `target/arm/tcg/a64.decode` to see how clean declarative decoding looks compared to old hand-coded bitmask switch statements.
-->

---

<!-- section: 2.2 Interactive IR Walkthrough -->
<!-- widget: tcg_ir -->
## Live Stepper: 8 AArch64 Instructions -> TCG IR -> `can_do_io`

Step through our **real captured `-d in_asm,op` output** — including the surprise second TB at `0x40100008`!

<!-- notes:
Pay special attention to the final step (`TB #2` at `0x40100008`): QEMU compiles `TB #1` assuming normal RAM (`can_do_io = 0`), hits PL011 MMIO at `0x09000000`, and immediately re-translates just `str w2, [x1]` with `can_do_io = 1`!
-->

---

<!-- section: 2.2 Opcode Cheatsheet -->
## Reading Common TCG IR Opcodes

| Guest Instruction | Real TCG IR | Takeaway |
| :--- | :--- | :--- |
| `mov x1, #0x09000000` | `mov_i64 x1,$0x9000000` | Direct virtual-reg constant load |
| `str w2, [x1]` | `qemu_st_i64 x2,loc5,noat+al+leul,2` | Size = `1 << 2 = 4` bytes, SoftMMU store |
| `movk x0, #0x8400, lsl #16` | `deposit_i64 x0,x0,$0x8400,$0x10,$0x10` | Bitfield insert (pos 16, len 16) |
| `hvc #0` | `call pre_hvc` + `call exception_with_syndrome_el` | Rare/complex ops delegate to C helpers |

<!-- notes:
Notice the IR is SSA-friendly and completely agnostic to whether the host machine is x86_64, arm64, or riscv64.
-->

---

<!-- section: 3. I/O Precision -->
## Why `can_do_io` Triggers Re-Translation

```text
TB #1 (0x40100000, 8 insns):  st8_i32 $0x0,env,-0x10   <-- can_do_io = 0
TB #2 (0x40100008, 1 insn):   st8_i32 $0x1,env,-0x10   <-- can_do_io = 1
```

1. Optimistic TB assumes loads/stores hit RAM (no mid-block device side effects)
2. Store to `0x09000000` hits `TLB_MMIO` while `can_do_io == 0`
3. SoftMMU aborts mid-TB, syncs `pc = 0x40100008`, and re-translates **1 instruction** with `can_do_io = 1`
4. Now PL011 executes safely with exact architectural state

<!-- notes:
This is one of the best real-world compiler/emulator invariants you can observe in 1 second with `-d in_asm,op`.
-->

---

<!-- section: 4. Source Map -->
## Core Source Reading Map

- [`accel/tcg/translate-all.c:261`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/translate-all.c#L261) — `tb_gen_code()`
- [`accel/tcg/translator.c:155`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/translator.c#L155) — `translator_loop()`
- [`target/arm/tcg/a64.decode`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/tcg/a64.decode) — AArch64 `decodetree` patterns
- [`target/arm/tcg/translate-a64.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/tcg/translate-a64.c) — `trans_*()` emitters
- [`docs/devel/tcg.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/tcg.rst) & [`docs/devel/tcg-ops.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/tcg-ops.rst)

<!-- notes:
Open **Lab 4 Workbench** to run `-d in_asm,op`, `-d op,out_asm`, and `-d op,op_opt` on our 8-instruction payload.
-->

---

<!-- section: 5-6. Lab 4 & Wrap-Up -->
## Next Steps: Lab 4 & Lecture 5

1. **Lab 4.1**: Capture live `-d in_asm,op` and spot `TB #2` at `0x40100008`
2. **Lab 4.2**: Inspect the generated host `PROLOGUE` with `-d op,out_asm`
3. **Lab 4.3**: Compare `-d op` vs `-d op,op_opt` to watch dead/redundant moves disappear

- Complete **Q1–Q5** in **Checkpoints**
- **Next Lecture (Lec 5)**: **TCG Backend, SoftMMU & MTTCG** — block chaining, software TLB, and multi-threaded emulation!

<!-- notes:
We now have IR. In Lecture 5, we'll compile it to real host machine code, link TBs together directly, and trace SoftMMU fast vs slow paths.
-->
