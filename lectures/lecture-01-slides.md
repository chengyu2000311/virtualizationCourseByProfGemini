<!-- section: Cover & Objectives -->
# Lecture 1: Virtualization Landscape, QEMU Boot State Machine, Event Loop & BQL

**CS 290Q · QEMU Architecture & Virtualization Engineering**

- Local codebase: QEMU `11.2.50` (`v11.2.0-562-ga8576ec53c`)
- Environment: Apple Silicon `arm64` macOS · `build/qemu-system-aarch64` (`hvf` / `tcg`)

### Four Core Objectives
1. Position QEMU using **Popek-Goldberg**, `Mode x Accelerator`, and modern alternatives (`crosvm`, `Firecracker`, containers, TEE)
2. Trace `main()` -> `qemu_init()` -> `qemu_main_loop()` and the 6-stage **`MachineInitPhase`** state machine
3. Explain **macOS (`CONFIG_DARWIN`)** `CFRunLoop` thread handoff and **BQL** lock ordering
4. Inspect a paused `virt` VM live using Monitor, `--trace`, `--preconfig`, and `lldb`

<!-- notes:
This deck distills the full Lecture 1 Notes into presentation-density slides. Use `Left / Right / Space` to navigate, `N` to toggle speaker notes, `G` for the 14-slide overview grid, and `F` for distraction-free focus mode.

The **Pixel Phone + Pixel Buds** case study has been moved to the **Capstone (prerequisites: Lectures 1-7)** so you can tackle it once QOM/qdev, MMIO, TCG, HVF/KVM, and VirtIO are all in place.
-->

---

<!-- section: 1.1 Foundations -->
## Popek-Goldberg (1974) & the Classical Obstacle

An efficient classical VMM (Hypervisor) must satisfy **three formal properties**:

- **Equivalence**: Guest software behaves identically to running on bare hardware
- **Resource Control**: The VMM retains complete control over physical resources
- **Efficiency**: The vast majority of innocuous non-privileged instructions execute directly on silicon

### Why Trap-and-Emulate Failed on Classic x86
- Classic approach: de-privilege the guest OS so sensitive instructions **trap into the VMM**
- **Classic x86 violated the Popek-Goldberg theorem**: it contained *sensitive but unprivileged* instructions (notably `POPF`)
- Result: silently ignored or altered behavior instead of trapping

<!-- notes:
Popek & Goldberg (1974) proved that an architecture is classically virtualizable if and only if **the set of sensitive instructions is a subset of the set of privileged instructions**. Because classic x86 had sensitive unprivileged instructions such as `POPF`, `SGDT`, and `SIDT`, pure trap-and-emulate could not work, giving rise to the two modern engineering paths on the next slide.
-->

---

<!-- section: 1.1 Two Paths -->
## Two Modern Solutions: DBT vs Hardware-Assisted Virtualization

| Dimension | Dynamic Binary Translation (DBT) | Hardware-Assisted Virtualization |
| :--- | :--- | :--- |
| **Core idea** | Translate guest basic blocks to host machine code at runtime | New CPU root/non-root modes + second-level page tables |
| **Examples** | Early VMware BT, QEMU **TCG** | Intel **VT-x / EPT**, AMD-V, ARM **EL2 + Stage-2** |
| **Host OS API** | Pure userspace software | macOS **`Hypervisor.framework` (HVF)**, Linux **`/dev/kvm`** |
| **Cross-architecture** | **Yes** (Host != Guest) | No (requires matching architecture) |
| **Performance** | Translation overhead; portable | Near-native execution speed |

<!-- notes:
Adams & Agesen (ASPLOS '06) famously showed that first-generation VT-x actually trailed mature binary translation on several workloads due to expensive VMExits. Once **EPT / NPT / Stage-2** hardware nested page tables arrived, hardware-assisted virtualization decisively won same-architecture workloads.
-->

---

<!-- section: 1.2-1.3 QEMU Taxonomy -->
## QEMU's 2D Taxonomy: `Mode x Accelerator`

- **Execution Mode**: **System Mode** (full machine, e.g. `qemu-system-aarch64`) vs **User Mode** (single process + syscall translation, [`linux-user/`](https://gitlab.com/qemu-project/qemu/-/tree/master/linux-user))
- **Accelerator ([`accel/`](https://gitlab.com/qemu-project/qemu/-/tree/master/accel))**: `tcg` · `hvf` · `kvm` · `whpx` · `xen`

| Dimension | `-accel tcg` | `-accel hvf` (Apple Silicon) |
| :--- | :--- | :--- |
| **Guest instruction execution** | TCG JIT compiles to host machine code | Apple Silicon cores execute natively |
| **Address translation** | SoftMMU / software TLB | Guest Stage-1 + hardware **Stage-2** (`hvf_vm_map`) |
| **Device emulation (PL011/GIC)** | QEMU userspace callbacks | **Still QEMU userspace callbacks** (via VMExit) |
| **Lab 1 command flags** | `-M virt -accel tcg -cpu cortex-a57` | `-M virt -accel hvf -cpu host` |

<!-- notes:
Keep this mental model front and center: **even with HVF or KVM enabled, QEMU remains the motherboard and control plane**. It constructs memory maps, instantiates devices, serves MMIO exits, runs Monitor/QMP, and drives the lifecycle state machine. The accelerator only replaces how guest CPU instructions execute.
-->

---

<!-- section: 1.4 Modern Ecosystem -->
<!-- widget: eco -->
## Is `crosvm` a Competitor to QEMU?

**Short answer**: **Yes** in the *same-architecture hardware virtualization + VirtIO* lane — it is a direct alternative there. It does **not** replace QEMU's cross-arch emulation (TCG), legacy hardware, or full enterprise live-migration stack.

<!-- notes:
Over 20+ years, QEMU accumulated millions of lines of C and a massive catalog of legacy devices (ISA, BIOS, IDE, PS/2, etc.), increasing its TCB, boot latency, memory footprint, and C memory-safety attack surface. Google's `crosvm` and AWS's `Firecracker` chose to build focused **Rust + modern VirtIO + multi-process `seccomp` sandbox** VMMs instead. Use the filter pills above to compare all 10 technologies.
-->

---

<!-- section: 1.4 Five Tracks -->
## Five Tracks in the Modern Virtualization Landscape

1. **All-in-One Emulator + VMM — QEMU**: Moat is TCG cross-arch, vast device/firmware catalog, VFIO, and live migration (plus incremental Rust devices in [`rust/`](https://gitlab.com/qemu-project/qemu/-/tree/master/rust))
2. **Lightweight Rust VMMs**: **`crosvm`** (ChromeOS / Cuttlefish / pKVM) · **`Firecracker`** (no PCI, ultra-fast cold start) · **`Cloud Hypervisor`** (VirtIO-PCI cloud VMs)
3. **Platform Frameworks & Type-1**: Distinguish macOS **`Hypervisor.framework` (low-level API used by QEMU)** vs **`Virtualization.framework` (high-level VMM used by OrbStack/vfkit)**; bare-metal Xen / ESXi / Hyper-V
4. **Containers & Hybrid Sandboxes**: Docker (`namespaces` + `cgroups`; on macOS runs inside a hidden Linux VM) · **`gVisor`** (Go userspace kernel) · **Kata Containers**
5. **Confidential & On-Device Secure VMs**: AMD SEV-SNP / Intel TDX / ARM CCA ([`confidential-guest-support.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/system/confidential-guest-support.rst)) · Android AVF / pKVM

<!-- notes:
People constantly confuse Apple's two macOS virtualization frameworks:
- **`Hypervisor.framework` (HVF)**: low-level vCPU creation, Stage-2 page-table mapping, and VMExit API — **zero built-in devices**. QEMU `-accel hvf` targets this.
- **`Virtualization.framework`**: higher-level VMM framework with built-in VirtIO disk/net/display/shared folders — conceptually closer to a streamlined `crosvm`.
-->

---

<!-- section: 2.1 Boot Pipeline -->
## QEMU `11.2.50` Boot Pipeline Overview

```mermaid
flowchart TD
    A["main() - system/main.c:69"] --> B["qemu_init() - system/vl.c:2861"]
    B --> C["qemu_init_subsystems()\n(Init QOM/Trace & acquire initial BQL)"]
    C --> D["Two-pass CLI parsing\n(Pass 1: -no-user-config)"]
    D --> E["qemu_create_machine()\n-> PHASE_MACHINE_CREATED"]
    E --> F["configure_accelerators()\n-> PHASE_ACCEL_CREATED"]
    F --> G["late_backends + migration_object_init()\n-> PHASE_LATE_BACKENDS_CREATED"]
    G --> H{"--preconfig?"}
    H -- "No" --> I["qmp_x_exit_preconfig()\n-> INITIALIZED -> READY"]
    H -- "Yes" --> J["Wait for exit_preconfig"]
    J --> I
    I --> K["main(): release BQL, spawn qemu_main\nMain thread enters CFRunLoopRun()"]
```

<!-- notes:
Even though `system/vl.c` is nearly 4,000 lines long, its backbone is remarkably clean: a **strictly monotonic 6-stage state machine**. Grasp the high-level flow here, then step through each phase's exact `file:line` and invariants on the next slide.
-->

---

<!-- section: 2.2 MachineInitPhase -->
<!-- widget: phase -->
## Core Abstraction: The 6-Stage `MachineInitPhase`

Defined in [`include/hw/core/qdev.h:1127-1158`](https://gitlab.com/qemu-project/qemu/-/blob/master/include/hw/core/qdev.h#L1127-1158), advanced monotonically by five `phase_advance()` calls.

<!-- notes:
Click through `#0` to `#5` above:
- Memorize **`#3 PHASE_LATE_BACKENDS_CREATED`**: this is where `--preconfig` pauses. Board CPUs and buses do not exist yet, so `info cpus` and `info qtree` are rejected.
- Contrast **`--preconfig` vs `-S`**: `-S` has already reached **`#5 PHASE_MACHINE_READY`**, and only holds `RunState` in `paused (prelaunch)`.
-->

---

<!-- section: 2.3 Engineering Rationale -->
## Three Design Decisions Worth Remembering in `vl.c`

1. **Why parse CLI options in two passes?** ([`system/vl.c:2918-2952`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c#L2918-2952))
   - Pass 1 scans solely for `-no-user-config` so the default config file is loaded (or skipped) *before* Pass 2 applies CLI overrides.
2. **Why does `configure_accelerators()` sit between early and late backends?**
   - It reads machine properties (e.g. `kernel-irqchip`), so it must follow `qemu_create_machine()`.
   - **Pitfall**: QOM objects created before `PHASE_ACCEL_CREATED` miss **global & compat properties**.
3. **Why does `--preconfig` exist?**
   - Lets management layers (like libvirt) tweak NUMA/topology via QMP before board CPUs and devices are instantiated.
   - Naming nuance: **QMP** uses `x-exit-preconfig` (hyphen); **HMP** uses `exit_preconfig` (underscore, [`hmp-commands.hx:70-85`](https://gitlab.com/qemu-project/qemu/-/blob/master/hmp-commands.hx#L70-85)).

<!-- notes:
These three ordering invariants cause the majority of subtle bugs when reading or modifying `system/vl.c`. Number 2 in particular bites contributors who instantiate a QOM object too early and silently lose machine/accelerator compat defaults.
-->

---

<!-- section: 3.1 macOS Threading -->
## macOS (`CONFIG_DARWIN`) Thread Handoff

CoreFoundation / Cocoa requires the **process main thread to stay inside `CFRunLoopRun()`**, so [`system/main.c:69-96`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/main.c#L69-96) transfers lock ownership:

```c
int main(int argc, char **argv)
{
    qemu_init(argc, argv);     // Acquires replay_mutex + BQL inside

    bql_unlock();              // Release order: inner BQL first,
    replay_mutex_unlock();     //                outer replay_mutex second

    if (qemu_main) {           // On macOS -> os_darwin_cfrunloop_main
        QemuThread main_loop_thread;
        qemu_thread_create(&main_loop_thread, "qemu_main",
                           qemu_default_main, NULL, QEMU_THREAD_DETACHED);
        return qemu_main();    // Main thread enters CFRunLoopRun()
    }
    ...
}
```

- **Deadlock check**: Removing `bql_unlock()` traps BQL forever inside `CFRunLoopRun()` and deadlocks the new `qemu_main` thread on startup.

<!-- notes:
Pay attention to strict lock ordering:
- Acquire: `replay_mutex_lock()` -> `bql_lock()`
- Release: `bql_unlock()` -> `replay_mutex_unlock()`
On Linux, `qemu_main` is `NULL`, so the main thread runs `qemu_default_main(NULL)` directly. On macOS, `qemu_main` points to `os_darwin_cfrunloop_main()`, forcing QEMU to spawn the detached `qemu_main` thread to run the event loop.
-->

---

<!-- section: 3.2 Main Event Loop -->
## Heart of the Event Loop: `os_host_main_loop_wait()`

`qemu_main_loop()` ([`system/runstate.c:1077`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/runstate.c#L1077)) polls control requests and runs `main_loop_wait(false)`:

```c
static int os_host_main_loop_wait(int64_t timeout)
{
    g_main_context_acquire(context);
    glib_pollfds_fill(&timeout);

    bql_unlock();                    // BQL dropped ONLY while sleeping
    replay_mutex_unlock();
    ret = qemu_poll_ns((GPollFD *)gpollfds->data, gpollfds->len, timeout);
    replay_mutex_lock();
    bql_lock();                      // Immediately re-acquired on wakeup

    glib_pollfds_poll();             // Dispatches FD callbacks WITH BQL held
    g_main_context_release(context);
    return ret;
}
```

- **Latency consequence**: If an FD callback blocks for 500 ms inside `glib_pollfds_poll()`, Monitor, timers, and every vCPU hitting MMIO stall for 500 ms.

<!-- notes:
This is arguably the single most important snippet in Lecture 1. The `qemu_main` thread holds the BQL almost continuously, releasing it only while blocked inside `qemu_poll_ns()`. That single fact motivates `IOThread` and asynchronous coroutines (Lecture 7).
-->

---

<!-- section: 3.3 BQL Visualizer -->
<!-- widget: bql -->
## Multi-Threading & BQL Ownership Flow

**Golden Rule**: vCPU threads **never hold the BQL** while executing guest instructions — only briefly during device MMIO exits or global state changes.

<!-- notes:
Step through states 1 -> 2 -> 3 -> 4 above and watch which thread box turns amber (holding BQL) vs teal (running lock-free). Because the BQL is QEMU's coarsest mutex, it must always be acquired as the outermost lock.
-->

---

<!-- section: 4. Source Map -->
## Core Source Reading Map

- [`system/main.c:44-96`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/main.c#L44-96) — `qemu_default_main()` and macOS BQL handoff
- [`system/vl.c:2821-2859`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c#L2821-2859) — `qmp_x_exit_preconfig()` board startup sequence
- [`system/vl.c:2861-2952`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c#L2861-2952) — `qemu_init()` and two-pass option parsing
- [`system/vl.c:3780-3890`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c#L3780-3890) — machine / accel / late_backends & compat notes
- [`include/hw/core/qdev.h:1127-1161`](https://gitlab.com/qemu-project/qemu/-/blob/master/include/hw/core/qdev.h#L1127-1161) — `MachineInitPhase` enum
- [`system/runstate.c:1018-1139`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/runstate.c#L1018-1139) — `main_loop_should_exit()` & `qemu_main_loop()`
- [`util/main-loop.c:331-355`](https://gitlab.com/qemu-project/qemu/-/blob/master/util/main-loop.c#L331-355) — `os_host_main_loop_wait()`
- [`include/qemu/main-loop.h:258-405`](https://gitlab.com/qemu-project/qemu/-/blob/master/include/qemu/main-loop.h#L258-405) — BQL invariants & `BQL_LOCK_GUARD()`
- [`hmp-commands.hx:70-85`](https://gitlab.com/qemu-project/qemu/-/blob/master/hmp-commands.hx#L70-85) — HMP `exit_preconfig` definition

<!-- notes:
Open the **Lab 1 Workbench** tab to check off each reading item as you go. Every row has a one-click VS Code jump and path copy button.
-->

---

<!-- section: 5-6. Lab 1 & Wrap-Up -->
## Next Steps: Lab 1, Checkpoints Q1-Q6 & Lecture 2

### Four Verified Local Labs (avoid `-nographic` + `-monitor stdio`!)
1. **Lab 1.1**: Compare `-accel tcg` vs `-accel hvf` with `info cpus / qtree / mtree / qom-tree /machine`
2. **Lab 1.2**: Trace `hvf_vm_map` for `flash0/1` and `mach-virt.ram` (note why `pl011` is absent)
3. **Lab 1.3**: Freeze at phase `#3` with `--preconfig`, then run `exit_preconfig`
4. **Lab 1.4**: Attach `lldb` to `phase_advance` and `qemu_main_loop` to watch macOS thread handoff live

### Wrap-Up Actions
- Open **Lab 1 Workbench** to copy verified commands and track completion
- Open **Checkpoints** to self-test Q1-Q6 (especially `crosvm` tradeoffs & BQL blocking)
- **Next Lecture (Lec 2)**: QOM & qdev — dissecting [`hw/arm/virt.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c)

<!-- notes:
The mystery left open in Lab 1.2 (why `pl011` and `gicv3_dist` do not appear in `hvf_vm_map`) will close completely in Lecture 3 (`MemoryRegion` / MMIO) and Lecture 6 (HVF Stage-2 Data Abort). Ping me whenever you are ready for Lecture 2!
-->
