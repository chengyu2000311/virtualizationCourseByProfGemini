# Lecture 4: TCG Dynamic Binary Translation (Part 1) — Frontend Decoding & IR

> **CS 290Q: QEMU Architecture & Virtualization Engineering**
> Codebase snapshot: QEMU `11.2.50` (`v11.2.0-562-ga8576ec53c`) · Core files: `accel/tcg/translator.c`, `accel/tcg/translate-all.c`, `target/arm/tcg/`

---

## Learning Objectives

After completing this lecture and Lab 4, you should be able to:

1. Explain why TCG breaks guest code into **Translation Blocks (TBs)** and what terminates a TB.
2. Trace the frontend pipeline inside [`tb_gen_code()`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/translate-all.c#L261) and [`translator_loop()`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/translator.c#L155).
3. Read **`decodetree`** specs (`a64.decode`) and decode TCG Intermediate Representation (`mov_i64`, `deposit_i64`, `qemu_st_i64`, helper calls).
4. Explain the real **`can_do_io` re-translation** we observed on our 8-instruction bare-metal payload at `0x40100008`.

---

## 1. Translation Blocks & the Frontend Pipeline

### 1.1 Why Translate One Block at a Time?

Interpreting one instruction at a time incurs huge fetch/decode dispatch overhead. Conversely, ahead-of-time compiling an entire OS kernel is impossible because of self-modifying code, dynamic page tables, and runtime-computed branches.

TCG hits the sweet spot with **Translation Blocks (TBs)**: straight-line sequences of guest instructions starting at a given `(pc, cs_base, flags)` state and stopping at the first:

- Control-flow instruction (branch, call, return, exception, `hvc`, `eret`)
- Guest page boundary (so invalidating a single page only flushes affected TBs)
- Maximum instruction budget (`max_insns`, or `1` when single-stepping / doing I/O re-translation)
- System register write that changes CPU execution mode

```mermaid
flowchart LR
    G["Guest AArch64 Bytes\n(0x40100000)"] --> D["decodetree\ntarget/arm/tcg/a64.decode"]
    D --> T["translator_loop()\naccel/tcg/translator.c:155"]
    T --> IR["TCG IR Ops\n(mov_i64, qemu_st_i64, call...)"]
    IR --> OPT["TCG Optimizer\n(dead code / constant folding)"]
    OPT --> BE["Backend Codegen (Lec 5)\ntcg_gen_code() -> Host Machine Code"]
```

### 1.2 Inside `tb_gen_code()` & `translator_loop()`

When a vCPU jumps to an untranslated PC, [`tb_gen_code()`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/translate-all.c#L261) allocates a `TranslationBlock` descriptor and invokes the target-agnostic driver [`translator_loop()`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/translator.c#L155):

1. **`init_disas_context()`**: Captures architectural execution flags (EL, endianness, SVE, Thumb, etc.) into `DisasContext`.
2. **`tb_start()`**: Emits the TB entry prologue (including checking pending interrupt/exit flags).
3. **`translate_insn()` (loop)**: Fetches one guest instruction, decodes it (via generated `decodetree` functions from [`target/arm/tcg/a64.decode`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/tcg/a64.decode)), and emits target-independent TCG ops via [`target/arm/tcg/translate-a64.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/tcg/translate-a64.c).
4. **`tb_stop()`**: Emits the epilogue updating `pc` and exiting (or preparing a direct jump slot for block chaining in Lecture 5).

---

## 2. Reading Real TCG IR (From Our 8-Instruction Payload)

### 2.1 Why `decodetree` Replaced Giant `switch` Statements

Legacy QEMU translators hand-wrote thousands of lines of bitmask `if`/`switch` decoding. Modern ARM, RISC-V, and LoongArch frontends use **`decodetree`** (`docs/devel/decodetree.rst`): a declarative text grammar matching instruction bit patterns and dispatching cleanly to `static bool trans_<INSN>(DisasContext *s, arg_<INSN> *a)`.

### 2.2 Dissecting Our Live `-d in_asm,op` Output

On our verified 8-instruction bare-metal payload at `0x40100000`:

| Guest AArch64 Instruction | Real TCG IR Emitted | Meaning |
| :--- | :--- | :--- |
| `mov x1, #0x09000000` | `mov_i64 x1,$0x9000000` | Load PL011 base into virtual register `x1` |
| `mov w2, #0x41` | `mov_i64 x2,$0x41` | Load `'A'` |
| `str w2, [x1]` | `qemu_st_i64 x2,loc5,noat+al+leul,2` | 4-byte (`1<<2 = 4`) little-endian SoftMMU store |
| `movk x0, #0x8400, lsl #16` | `deposit_i64 x0,x0,$0x8400,$0x10,$0x10` | Bitfield insert at bit offset 16, width 16 |
| `hvc #0` | `call pre_hvc,...` + `call exception_with_syndrome_el,...` | Delegate hypercall/PSCI to C helper function |

Notice the genius of **TCG IR**: `mov_i64`, `deposit_i64`, and `qemu_st_i64` are completely **host-independent**. The exact same frontend generates identical IR whether running on an x86_64 host or an Apple Silicon `arm64` host.

---

## 3. Case in Point: The `can_do_io` Re-Translation Phenomenon

Look closely at the **prologue** of our two TBs captured in Lab 4.1:

```text
TB #1 (starts at 0x40100000, translates all 8 instructions):
  st8_i32 $0x0,env,$0xfffffffffffffff0    <-- can_do_io = 0 !

TB #2 (starts at 0x40100008, ONLY 1 instruction: str w2, [x1]):
  st8_i32 $0x1,env,$0xfffffffffffffff0    <-- can_do_io = 1 !
```

**Why did QEMU translate `0x40100008` a second time?!**

When `TB #1` executes `str w2, [x1]` at `0x40100008`, `x1 = 0x09000000` turns out to be **PL011 MMIO** (an I/O access that may trigger interrupts, timers, or side effects, and must run with exact `pc` and BQL state!). Because `TB #1` was compiled optimistically with **`can_do_io = 0`** (assuming normal RAM accesses mid-block), the SoftMMU refuses to execute the I/O side effect mid-TB, exits back to the CPU loop, and **re-translates `0x40100008` as a single-instruction TB with `can_do_io = 1`**!

That guarantees I/O instructions always execute with precise architectural state and clean exit boundaries.

---

## 4. Required Reading

### 4.1 Local Source Reading List

- [`accel/tcg/translate-all.c:261`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/translate-all.c#L261) — `tb_gen_code()` orchestrating TB allocation, frontend translation, and backend codegen.
- [`accel/tcg/translator.c:155`](https://gitlab.com/qemu-project/qemu/-/blob/master/accel/tcg/translator.c#L155) — `translator_loop()` target-independent translation driver.
- [`target/arm/tcg/a64.decode`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/tcg/a64.decode) — Declarative `decodetree` patterns for AArch64 instructions.
- [`target/arm/tcg/translate-a64.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/target/arm/tcg/translate-a64.c) — AArch64 `trans_*()` callbacks emitting TCG IR ops.
- [`docs/devel/tcg.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/tcg.rst) — High-level TCG architecture and frontend/backend boundaries.
- [`docs/devel/tcg-ops.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/tcg-ops.rst) — Complete specification of TCG IR opcodes (`mov_i64`, `deposit_i64`, `qemu_ld/st`).
- [`docs/devel/decodetree.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/decodetree.rst) — Syntax and generator design for `decodetree`.

### 4.2 Theory & Official References

- Fabrice Bellard, *"QEMU, a Fast and Portable Dynamic Translator"* (USENIX ATC '05) — Sections 3-4 on dynamic translation and helpers.
- QEMU Developer Docs: [`docs/devel/tcg-ops.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/tcg-ops.rst) — Reference manual for IR semantics.

---

## 5. Hands-on Lab 4 (Capturing Live TCG IR & Re-Translation)

```bash
export QEMU_REPO=/path/to/your/qemu
export QEMU_BIN="$QEMU_REPO/build/qemu-system-aarch64"
```

### Lab 4.1: Dump Guest Bytes & TCG IR (`-d in_asm,op`)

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
  -d in_asm,op
```

**What to observe**:
1. First block (`0x40100000`) translates all 8 instructions with `st8_i32 $0x0,env,$0xfffffffffffffff0`.
2. Right after, a second block starts at `0x40100008` with `OBJD-T: 220000b9` (just `str w2, [x1]`) and `st8_i32 $0x1,env,$0xfffffffffffffff0`!

---

### Lab 4.2: Inspect Host Machine Code (`-d out_asm`)

Swap `-d in_asm,op` for `-d in_asm,out_asm` (or add `out_asm`):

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
  -d op,out_asm | head -n 75
```

Notice the `PROLOGUE` emitted once into the code cache before any guest TB executes — it saves host callee-saved registers and transfers control into translated guest blocks.

---

### Lab 4.3: Experiment with `-d op_opt` (Before vs After IR Optimization)

Compare `-d op` vs `-d op,op_opt` on the exact same command. Notice how redundant temporary copies (like `mov_i64 loc4,x1; mov_i64 loc5,loc4`) get eliminated or folded before backend register allocation!

---

## 6. Recitation / Checkpoints

### Q1. Why does TCG insert an intermediate representation instead of translating AArch64 directly into host machine code?

<details>
<summary>Show reference answer</summary>

With `M` guest ISAs and `N` host ISAs, direct translation requires `M × N` compilers. A shared host-independent IR reduces the engineering matrix to `M` frontends plus `N` backends (`M + N`), and lets optimization passes (dead-code elimination, constant folding, liveness analysis) be written once.

</details>

### Q2. In `qemu_st_i64 x2,loc5,noat+al+leul,2`, what does the trailing `2` encode?

<details>
<summary>Show reference answer</summary>

It is the base-2 logarithm of the access size (`MemOp` size field): `1 << 2 = 4` bytes (matching `str w2, [x1]`, a 32-bit little-endian store).

</details>

### Q3. Why did `0x40100008` get re-translated as a single-instruction TB with `st8_i32 $0x1,env,-0x10`?

<details>
<summary>Show reference answer</summary>

`0x40100008` stores to `0x09000000` (PL011 MMIO). Performing I/O mid-TB when `can_do_io == 0` would leave `pc` and CPU state stale if the device callback raised an IRQ or triggered an exit. QEMU aborts the optimistic TB and re-translates just that instruction with `can_do_io = 1` so it runs cleanly with exact architectural state.

</details>

### Q4. Why do complex instructions like `hvc #0` emit `call exception_with_syndrome_el` instead of pure inline TCG ops?

<details>
<summary>Show reference answer</summary>

Rare, control-heavy, or architecturally complex operations (hypercalls, floating-point edge cases, TLB maintenance, crypto) would bloat generated code cache if expanded inline. Emitting a C **helper call** keeps translated code compact while reusing clean, auditable C implementations.

</details>

### Q5. Why must a Translation Block stop at a guest page boundary?

<details>
<summary>Show reference answer</summary>

Guest page tables map memory at page granularity, and code pages can be unmapped or overwritten independently. Restricting each TB to stay within one page (or at most crossing once cleanly) makes page-based TB invalidation and permission checks much simpler and avoids stale cross-page translations.

</details>

---

## Next Lecture Preview

**Lecture 5: TCG Dynamic Binary Translation (Part 2) — Backend, SoftMMU & MTTCG**
Now that we have TCG IR, we will follow [`tcg_gen_code()`](https://gitlab.com/qemu-project/qemu/-/blob/master/tcg/tcg.c#L6606) into the AArch64 backend, watch **`tb_add_jump()`** chain TBs directly together, trace **SoftMMU TLB** fast vs slow paths, and inspect multi-threaded TCG (**MTTCG**).
