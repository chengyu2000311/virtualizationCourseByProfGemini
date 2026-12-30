# Lecture 1: Virtualization Landscape, QEMU Boot State Machine, Event Loop & BQL

> **CS 290Q: QEMU Architecture & Virtualization Engineering**
> Codebase snapshot: QEMU `11.2.50` (`v11.2.0-562-ga8576ec53c`) · Host: `arm64` macOS · Target: `qemu-system-aarch64 -M virt`

---

## Learning Objectives

After completing this lecture and Lab 1, you should be able to:

1. Position QEMU using **Popek-Goldberg**, the `Mode x Accelerator` taxonomy, and contrast `tcg`, `hvf`, lightweight Rust VMMs (`crosvm`, `Firecracker`, `Cloud Hypervisor`), Type-1 hypervisors, containers, `gVisor`, and confidential VMs.
2. Trace `qemu-system-aarch64` from `main()` to `qemu_main_loop()` and explain the ordering invariants of the six-stage **`MachineInitPhase`** state machine and `--preconfig`.
3. Explain the **macOS (`CONFIG_DARWIN`) thread handoff**: why the main thread stays inside `CFRunLoopRun()` and how the detached `qemu_main` thread takes ownership of the **BQL (Big QEMU Lock)**.
4. Identify the exact point where **`os_host_main_loop_wait()`** releases and re-acquires the BQL, and analyze its interaction with vCPU threads.
5. Inspect a paused ARM64 `virt` VM using Monitor, `--trace`, `--preconfig`, and `lldb`.

---

## 1. Virtualization Foundations (From Popek-Goldberg to QEMU 11.2.50)

### 1.1 The Classic Virtualization Problem & Two Modern Paths

In **Popek & Goldberg (1974)**, an efficient classical Virtual Machine Monitor (VMM / Hypervisor) must satisfy three properties:

- **Equivalence / Fidelity**: Software running inside the VM behaves identically to running on physical hardware.
- **Resource Control / Safety**: The VMM retains full control of physical resources; guests cannot bypass the VMM to manipulate hardware directly.
- **Efficiency / Performance**: The vast majority of innocuous non-privileged instructions execute directly on the physical CPU without software interpretation.

The classic implementation mechanism is **Trap-and-Emulate**: run the guest OS at a lower privilege level so that sensitive instructions (which inspect or modify system configuration) trigger a hardware trap into the VMM, where software emulates the instruction's semantics.

Historically, this hit a famous wall: **classic x86 failed the Popek-Goldberg virtualizability condition**. Several *sensitive but unprivileged* instructions (most famously `POPF`) silently behaved differently or ignored flag updates at lower privilege levels instead of trapping. This drove two modern engineering solutions:

1. **Dynamic Binary Translation (DBT)**: Translate guest instruction blocks into host machine code at runtime instead of relying on traps (pioneered by early VMware and QEMU's **TCG**). Its killer advantage is full cross-architecture portability.
2. **Hardware-Assisted Virtualization**: Silicon vendors added dedicated virtualization modes and second-level address translation — **Intel VT-x / AMD-V + EPT/NPT** on x86, and **EL2 + Stage-2 page tables** on ARMv8. macOS exposes Apple Silicon's EL2 support via **`Hypervisor.framework` (HVF)**; Linux exposes it via **`/dev/kvm`**.

### 1.2 QEMU's Two-Dimensional Taxonomy

To navigate QEMU's codebase cleanly, separate two orthogonal axes:

- **Execution Mode**
  - **System Mode**: Emulates an entire computer (CPUs, RAM, buses, interrupt controllers, UART/disk/NIC peripherals) capable of booting a full OS. Example: `qemu-system-aarch64`.
  - **User Mode**: Emulates only CPU instructions and Linux/BSD syscall ABI translation ([`linux-user/`](https://gitlab.com/qemu-project/qemu/-/tree/master/linux-user) and [`bsd-user/`](https://gitlab.com/qemu-project/qemu/-/tree/master/bsd-user)), with no hardware devices or MMU emulation.
- **Accelerator Backend**
  - Under [`accel/`](https://gitlab.com/qemu-project/qemu/-/tree/master/accel), QEMU defines a unified interface for `tcg`, `kvm`, `hvf`, `whpx`, `xen`, and others. Running `build/qemu-system-aarch64 -accel help` on this Apple Silicon Mac reports **`hvf`** and **`tcg`**.

### 1.3 Responsibility Split: `-accel tcg` vs `-accel hvf`

| Dimension | `-accel tcg` (Software DBT) | `-accel hvf` (Hardware-Assisted) |
| :--- | :--- | :--- |
| **Who executes guest CPU instructions** | TCG JIT compiles ARM64 blocks into host machine code inside QEMU | Apple Silicon physical cores execute natively via `Hypervisor.framework` |
| **Cross-architecture support** | Yes (host and guest ISAs may differ) | No (host and guest must both be `arm64`) |
| **GVA -> GPA -> HPA translation** | QEMU's **SoftMMU / software TLB** | Guest Stage-1 page tables + hardware **Stage-2** (configured via `hvf_vm_map`) |
| **Device emulation (PL011, GIC, VirtIO)** | Emulated in QEMU userspace | **Still emulated in QEMU userspace** (MMIO accesses trigger VMExits back to QEMU) |
| **Lab 1 recommended flags** | `-M virt -accel tcg -cpu cortex-a57` | `-M virt -accel hvf -cpu host` |

> **Key Takeaway**: Even with HVF or KVM enabled, **QEMU remains the motherboard and control plane**. It constructs memory maps, assembles device trees, handles MMIO exits, serves Monitor/QMP, and drives the lifecycle state machine. The accelerator only replaces *how guest instructions execute*.

### 1.4 The Modern Virtualization Landscape: Is `crosvm` a Competitor to QEMU?

**One-line verdict**: In the **same-architecture hardware virtualization + VirtIO** lane, **`crosvm` is a direct competitor and replacement for QEMU** — yet it does not cover QEMU's broader footprint (cross-architecture emulation, legacy hardware, or full enterprise live migration).

The tension boils down to a classic systems tradeoff:
- **QEMU's historical weight**: Over two decades of aiming for universal compatibility, QEMU accumulated millions of lines of C and a huge catalog of legacy devices (ISA, BIOS, IDE, PS/2, historical NICs/sound cards). That brings a larger **TCB (Trusted Computing Base)**, higher memory footprint, slower cold starts, and C memory-safety attack surface.
- **The lightweight Rust VMM thesis**: If modern Linux/Android cloud and edge VMs only need **KVM/HVF acceleration + minimal VirtIO devices**, why not write a focused VMM from scratch in **Rust**?

```mermaid
flowchart LR
    Root["Modern Isolation & Virtualization Landscape"] --> DBT["Software Emulation / DBT"]
    Root --> HW["Hardware-Assisted Virtualization (KVM / HVF / VT-x / EL2)"]
    Root --> Sand["Userspace Kernel Sandbox"]
    Root --> Cont["OS-Level Containers"]
    Root --> Conf["Confidential / Secure Edge VMs"]

    DBT --> QEMU_TCG["QEMU (TCG)\nCross-arch emulation"]

    HW --> General["General-Purpose VMM\nQEMU (+ KVM / HVF)"]
    HW --> Light["Lightweight Rust VMMs\ncrosvm / Firecracker / Cloud Hypervisor"]
    HW --> Native["Platform Frameworks & Type-1\nApple Virtualization.framework / Xen / ESXi"]

    Sand --> GVisor["gVisor\n(Userspace kernel in Go)"]
    Cont --> Docker["Docker / OCI\n(namespaces + cgroups)"]
    Light -. "pluggable VMM" .-> Kata["Kata Containers\n(MicroVM-backed containers)"]
    General -. "pluggable VMM" .-> Kata

    Conf --> TEE["SEV-SNP / TDX / ARM CCA\n& Android AVF / pKVM"]
```

We can group today's virtualization ecosystem into **five main tracks**:

1. **All-in-One Emulator + VMM (QEMU)**
   - Enduring moat: **TCG cross-arch translation**, unmatched hardware and firmware coverage (UEFI/BIOS, legacy boards, embedded SoCs), mature **VFIO passthrough**, and enterprise **live migration**.
   - QEMU is also evolving from within: [`rust/`](https://gitlab.com/qemu-project/qemu/-/tree/master/rust) introduces Rust incrementally for safer new device models.
2. **Modern Safety-Focused / Minimalist Rust VMMs (`crosvm`, `Firecracker`, `Cloud Hypervisor`)**
   - **`crosvm` (Google)**: Originated in ChromeOS and now powers **Android Cuttlefish** and **Android pKVM**. Emphasizes **Rust memory safety + multi-process device sandboxing + `seccomp`**, built around standard VirtIO (`virtio-gpu`, `virtio-vsock`, `virtio-wl`, etc.).
   - **`Firecracker` (AWS)**: Forked from early `crosvm` for AWS Lambda / Fargate. Drops PCI and traditional BIOS entirely, keeping only a tiny set of **VirtIO-MMIO** devices for millisecond-level cold boots and extreme multi-tenant density.
   - **`Cloud Hypervisor` (Intel / Microsoft / Linux Foundation, via `rust-vmm`)**: Balances minimalism and generality for modern cloud-native VMs with **VirtIO-PCI**, hotplug, VFIO, and live migration.
3. **Platform High-Level Frameworks & Type-1 Hypervisors**
   - Do **not** confuse Apple's two macOS frameworks:
     - **`Hypervisor.framework` (HVF)**: Low-level hardware virtualization API (vCPU creation, Stage-2 page-table mapping, VMExit handling — **no devices**). This is what QEMU `-accel hvf` calls.
     - **`Virtualization.framework`**: High-level VMM framework with built-in VirtIO disk/network/graphics/shared folders, used by OrbStack, UTM, and `vfkit`.
   - **Type-1 bare-metal hypervisors**: **Xen** (Dom0/DomU split; historically HVM guests reused QEMU as the device-model process), **VMware ESXi**, and **Microsoft Hyper-V**.
4. **Containers & Hybrid Isolation (Docker / `gVisor` / Kata Containers)**
   - **Containers (`namespaces` + `cgroups`)**: Share the host kernel for near-zero overhead and instant startup, but offer weaker isolation than hardware VMs. *Note*: Docker on macOS actually boots a hidden lightweight Linux VM (typically via `Virtualization.framework` or QEMU) underneath.
   - **`gVisor` (Google)**: Intercepts application syscalls and implements a restricted Linux kernel surface in Go to shrink host kernel exposure.
   - **Kata Containers**: Wraps OCI container images inside lightweight VMs, combining container UX with hardware VM isolation (pluggable QEMU / Cloud Hypervisor / Firecracker backends).
5. **Confidential Computing & Protected Edge VMs**
   - Cloud TEEs: **AMD SEV-SNP / Intel TDX / ARM CCA** treat even the host OS and hypervisor as untrusted, using hardware memory encryption to protect guest state (see [`docs/system/confidential-guest-support.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/system/confidential-guest-support.rst)).
   - Mobile TEE virtualization: **Android AVF + pKVM** isolates security-sensitive workloads in protected VMs (heavily using `crosvm` in userspace).

#### Side-by-Side Comparison

| Technology / Project | Isolation Mechanism | Primary Language | Cross-Arch | Typical Use Case | Relationship to QEMU |
| :--- | :--- | :--- | :---: | :--- | :--- |
| **QEMU** | TCG DBT / KVM / HVF / Xen | C (incremental Rust) | **Yes** (TCG) | Cross-arch dev, embedded emulation, cloud & legacy OS | Baseline / universal Swiss Army knife |
| **`crosvm`** | KVM / pKVM + multi-process sandbox | Rust | No | ChromeOS, Android Cuttlefish, AVF/pKVM | **Direct competitor** (same-arch + VirtIO) |
| **`Firecracker`** | KVM + minimal VirtIO-MMIO | Rust | No | Serverless (AWS Lambda / Fargate) | **Targeted alternative** (microVMs) |
| **`Cloud Hypervisor`** | KVM / MSHV + modern VirtIO-PCI | Rust | No | Cloud-native Linux VMs | **Direct competitor** (modern cloud subset) |
| **Apple `Virtualization.framework`** | Wraps HVF + built-in VirtIO devices | Swift / Obj-C / C++ | No | macOS Linux/macOS VMs (OrbStack, `vfkit`) | Platform-native high-level alternative |
| **Xen / ESXi / Hyper-V** | Type-1 bare-metal hypervisor | C / C++ | No | Data centers, enterprise/public clouds | Peer layer (Xen historically reused QEMU devices) |
| **Docker / OCI Containers** | Shared kernel (`namespaces` + `cgroups`) | Go / C | No (needs binfmt+QEMU) | Microservices & packaging | Complementary layer |
| **`gVisor`** | Userspace kernel intercepting syscalls | Go | No | High-security multi-tenant sandboxes | Middle ground (no full guest kernel) |

---

## 2. QEMU 11.2.50 Boot Pipeline & 6-Stage State Machine

Opening [`system/vl.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c) (~3,900 lines) can look intimidating, but the main spine is straightforward: it is a **strictly monotonic 6-stage state machine**.

### 2.1 Boot Spine Overview

```mermaid
flowchart TD
    A["main() - system/main.c:69"] --> B["qemu_init() - system/vl.c:2861"]
    B --> C["qemu_init_subsystems() - system/runstate.c:1104\n(Init QOM/Trace/CPU list & acquire initial BQL)"]
    C --> D["Two-pass CLI parsing\n(Pass 1: -no-user-config; Pass 2: all options)"]
    D --> E["qemu_create_machine()\nsystem/vl.c:3799"]
    E --> F["PHASE_MACHINE_CREATED\nsystem/vl.c:3819"]
    F --> G["configure_accelerators()\nsystem/vl.c:3825"]
    G --> H["PHASE_ACCEL_CREATED\nsystem/vl.c:3826"]
    H --> I["qemu_create_late_backends()\n& migration_object_init()"]
    I --> J["PHASE_LATE_BACKENDS_CREATED\nsystem/vl.c:3856"]
    J --> K{"--preconfig passed?"}
    K -- "No (default)" --> L["qmp_x_exit_preconfig()\nsystem/vl.c:2821"]
    K -- "Yes (pause for QMP/HMP)" --> M["Wait for exit_preconfig / x-exit-preconfig"]
    M --> L
    L --> N["qemu_init_board() -> machine_run_board_init()\n-> PHASE_MACHINE_INITIALIZED (hw/core/machine.c:1709)"]
    N --> O["qemu_create_cli_devices()\n(Create -device objects)"]
    O --> P["qemu_machine_creation_done() -> qdev_machine_creation_done()\n-> PHASE_MACHINE_READY (hw/core/machine.c:1757)"]
    P --> Q["main(): bql_unlock() & replay_mutex_unlock()\nSpawn qemu_main thread & enter CFRunLoopRun()"]
    Q --> R["qemu_default_main() -> bql_lock()\n-> qemu_main_loop() (system/runstate.c:1077)"]
```

### 2.2 Core Abstraction: `MachineInitPhase`

Defined in [`include/hw/core/qdev.h:1127-1158`](https://gitlab.com/qemu-project/qemu/-/blob/master/include/hw/core/qdev.h#L1127-1158), `MachineInitPhase` enforces which objects exist, which properties may still be modified, and whether newly added devices count as cold-plugged or hot-plugged:

| Enum Value | `phase_advance()` Call Site | Core Invariant |
| :--- | :--- | :--- |
| `PHASE_NO_MACHINE` | Initial state | `current_machine` is still `NULL` |
| `PHASE_MACHINE_CREATED` | [`system/vl.c:3819`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c#L3819) | `current_machine` created and machine options applied; `current_machine->accel` is still `NULL` |
| `PHASE_ACCEL_CREATED` | [`system/vl.c:3826`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c#L3826) | Accelerator (`tcg` / `hvf`) initialized; machine & accel compat/global properties are registered |
| `PHASE_LATE_BACKENDS_CREATED` | [`system/vl.c:3856`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c#L3856) | Late backends (e.g. `memory-backend-*`) depending on compat properties are created |
| `PHASE_MACHINE_INITIALIZED` | [`hw/core/machine.c:1709`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/core/machine.c#L1709) | `machine_class->init` completed; board CPUs, RAM, GIC, PL011, and buses exist; added devices are **cold-plugged** |
| `PHASE_MACHINE_READY` | [`hw/core/machine.c:1757`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/core/machine.c#L1757) | Cold-plug checks complete; vCPUs may start; future devices are **hot-plugged** and preconfig restrictions lift |

### 2.3 Three Important Engineering Decisions

1. **Why parse command-line arguments in two passes?**
   In [`system/vl.c:2918-2952`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c#L2918-2952), Pass 1 scans `argv` solely for `-no-user-config` (`QEMU_OPTION_nouserconfig`). The default config file (`qemu_read_default_config_file`) must be loaded *before* Pass 2 parses options so CLI flags properly override config-file defaults.
2. **Why split `early_backends` and `late_backends`, with `configure_accelerators()` in between?**
   As commented in [`system/vl.c:3821-3862`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c#L3821-3862):
   - `configure_accelerators()` reads machine properties (such as `kernel-irqchip`), so it must follow `qemu_apply_machine_options()`.
   - **Gotcha**: Any QOM object instantiated before `PHASE_ACCEL_CREATED` misses **global properties** and **machine/accelerator compat properties**. Memory backends and `migration_object_init()` are therefore deferred until `qemu_create_late_backends()`.
   - Early backends cover lower-level facilities (basic chardevs, early monitor sockets) needed so `--preconfig` can already accept commands.
3. **Why does `--preconfig` exist?**
   When `--preconfig` is passed, [`system/vl.c:3880-3882`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c#L3880-3882) skips calling `qmp_x_exit_preconfig()`. QEMU pauses at `PHASE_LATE_BACKENDS_CREATED` (before CPUs and board devices exist) so management layers can configure NUMA or topology dynamically via QMP, then exit preconfig to proceed.
   > **Naming nuance**: In **QMP** the command is `x-exit-preconfig` (hyphen + `x-` prefix); in **HMP** (the interactive `(qemu)` prompt) it is `exit_preconfig` (underscore), defined in [`hmp-commands.hx:70-85`](https://gitlab.com/qemu-project/qemu/-/blob/master/hmp-commands.hx#L70-85), which calls [`qmp_x_exit_preconfig()`](https://gitlab.com/qemu-project/qemu/-/blob/master/monitor/hmp-cmds.c#L176-182).

---

## 3. Threading Model, Event Loop & BQL (Big QEMU Lock)

### 3.1 macOS (`CONFIG_DARWIN`) Thread Handoff

On Linux, the main thread directly enters `qemu_main_loop()`. On **macOS**, CoreFoundation / Cocoa requires the **process main thread to be reserved for UI event pumping (`CFRunLoopRun()`)**. Look at how [`system/main.c:44-96`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/main.c#L44-96) transfers lock ownership cleanly:

```c
static void *qemu_default_main(void *opaque)
{
    int status;

    replay_mutex_lock();
    bql_lock();
    status = qemu_main_loop();
    qemu_cleanup(status);
    bql_unlock();
    replay_mutex_unlock();

    exit(status);
}

#ifdef CONFIG_DARWIN
static int os_darwin_cfrunloop_main(void)
{
    CFRunLoopRun();
    g_assert_not_reached();
}
int (*qemu_main)(void) = os_darwin_cfrunloop_main;
#endif

int main(int argc, char **argv)
{
    qemu_init(argc, argv);

    bql_unlock();
    replay_mutex_unlock();

    if (qemu_main) {
        QemuThread main_loop_thread;
        qemu_thread_create(&main_loop_thread, "qemu_main",
                           qemu_default_main, NULL, QEMU_THREAD_DETACHED);
        return qemu_main();
    } else {
        qemu_default_main(NULL);
        g_assert_not_reached();
    }
}
```

Key lines:
1. Inside `qemu_init()`, `qemu_init_subsystems()` ([`system/runstate.c:1104-1114`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/runstate.c#L1104-1114)) calls `bql_lock()` to hold newly spawned vCPU threads back until initialization completes.
2. Once `qemu_init()` returns, `main()` explicitly calls **`bql_unlock()`** and **`replay_mutex_unlock()`**.
3. On macOS (`CONFIG_DARWIN`), `qemu_main` is non-NULL and points to `os_darwin_cfrunloop_main()`.
4. `main()` spawns a detached thread named `"qemu_main"` running `qemu_default_main()` (which re-acquires `replay_mutex_lock()` -> `bql_lock()` and enters `qemu_main_loop()`), while the main thread enters `CFRunLoopRun()`.

> **Lock ordering invariant**: Always acquire `replay_mutex` outer, `BQL` inner; release in reverse order (`bql_unlock()` then `replay_mutex_unlock()`).

### 3.2 `qemu_main_loop()` & `os_host_main_loop_wait()`

Inside [`system/runstate.c:1077-1086`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/runstate.c#L1077-1086), the top-level event loop is remarkably concise:

```c
int qemu_main_loop(void)
{
    int status = EXIT_SUCCESS;

    while (!main_loop_should_exit(&status)) {
        main_loop_wait(false);
    }

    return status;
}
```

Each iteration does two things:
1. **`main_loop_should_exit()`** ([`system/runstate.c:1018-1075`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/runstate.c#L1018-1075)): Services cross-thread control requests — `debug`, `suspend`, `shutdown`, `reset`, `wakeup`, `powerdown`, and `vmstop`. Other threads raise a flag and call `qemu_notify_event()` to wake the event loop promptly.
2. **`main_loop_wait(false)`** ([`util/main-loop.c:598-640`](https://gitlab.com/qemu-project/qemu/-/blob/master/util/main-loop.c#L598-640)): Gathers registered file descriptors and the nearest timer deadline `timeout_ns`, then calls **`os_host_main_loop_wait(timeout_ns)`** (POSIX version at [`util/main-loop.c:331-355`](https://gitlab.com/qemu-project/qemu/-/blob/master/util/main-loop.c#L331-355)):

```c
static int os_host_main_loop_wait(int64_t timeout)
{
    GMainContext *context = g_main_context_default();
    int ret;

    g_main_context_acquire(context);
    glib_pollfds_fill(&timeout);

    bql_unlock();
    replay_mutex_unlock();

    ret = qemu_poll_ns((GPollFD *)gpollfds->data, gpollfds->len, timeout);

    replay_mutex_lock();
    bql_lock();

    glib_pollfds_poll();
    g_main_context_release(context);

    return ret;
}
```

This is the core concurrency mechanism in QEMU's main loop: **the `qemu_main` thread holds the BQL almost continuously, releasing it only while sleeping inside `qemu_poll_ns()`**. The moment an FD becomes ready, `qemu_notify_event()` fires, or a timer expires, it immediately re-acquires the BQL before dispatching GLib callbacks (`glib_pollfds_poll()`) and timers (`qemu_clock_run_all_timers()`).

### 3.3 BQL Invariants & Multi-Thread Collaboration

A running `qemu-system-aarch64` process typically contains:
- **Main Thread (macOS)**: runs `CFRunLoopRun()` for Cocoa/UI events.
- **`qemu_main` Thread**: runs `qemu_main_loop()`, handling Monitor/QMP, chardev I/O, timers, Bottom Halves (BH), and VM runstate transitions.
- **vCPU Threads**: one host OS thread per virtual core (both TCG and HVF).
- **IOThreads (optional)**: offload high-throughput VirtIO polling from `qemu_main` (Lecture 7).
- **RCU Thread**: reclaims lock-free data structures (such as stale `FlatView` snapshots) after grace periods.

[`include/qemu/main-loop.h:258-380`](https://gitlab.com/qemu-project/qemu/-/blob/master/include/qemu/main-loop.h#L258-380) and [`system/cpus.c:516`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/cpus.c#L516) document two iron rules:
- **Outermost lock rule**: BQL is the coarsest lock in QEMU and must always be acquired outside other internal locks.
- **vCPU golden rule**: vCPU threads **never hold the BQL** while executing guest instructions (TCG JIT or HVF `hv_vcpu_run`). They acquire it briefly only on exits that touch shared device or global VM state (e.g. MMIO to PL011 UART or GIC), then release it immediately.

```mermaid
sequenceDiagram
    participant Main as "qemu_main Thread"
    participant BQL as "Big QEMU Lock (BQL)"
    participant VCPU as "vCPU #0 Thread"

    Note over Main,BQL: main_loop_wait() prepare phase (holds BQL)
    Main->>Main: glib_pollfds_fill() computes soonest timer deadline
    Main->>BQL: bql_unlock()
    Note over Main: Sleeping inside qemu_poll_ns()

    Note over VCPU: Running guest code lock-free (TCG or HVF)
    VCPU->>VCPU: Guest writes PL011 register (MMIO exit)
    VCPU->>BQL: bql_lock() (succeeds immediately while main sleeps)
    VCPU->>VCPU: Device callback (update FIFO / IRQ state)
    VCPU->>BQL: bql_unlock()
    Note over VCPU: Resume guest execution

    Note over Main: FD ready or timer expired; qemu_poll_ns() returns
    Main->>BQL: bql_lock()
    Main->>Main: glib_pollfds_poll() & qemu_clock_run_all_timers()
```

---

## 4. Required Reading

### 4.1 Local Source Reading List

- [`system/main.c:44-96`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/main.c#L44-96) — `qemu_default_main()`, `os_darwin_cfrunloop_main()`, and BQL ownership handoff in `main()`.
- [`system/vl.c:2821-2859`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c#L2821-2859) — `qmp_x_exit_preconfig()` sequencing board init, CLI devices, and autostart.
- [`system/vl.c:2861-2952`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c#L2861-2952) — `qemu_init()` entry point and two-pass CLI parsing.
- [`system/vl.c:3780-3890`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c#L3780-3890) — `qemu_create_machine()`, `configure_accelerators()`, `late_backends`, and compat property comments.
- [`include/hw/core/qdev.h:1127-1161`](https://gitlab.com/qemu-project/qemu/-/blob/master/include/hw/core/qdev.h#L1127-1161) — `MachineInitPhase` six-stage enum definition.
- [`system/runstate.c:1018-1139`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/runstate.c#L1018-1139) — `main_loop_should_exit()`, `qemu_main_loop()`, and `qemu_init_subsystems()`.
- [`util/main-loop.c:331-355`](https://gitlab.com/qemu-project/qemu/-/blob/master/util/main-loop.c#L331-355) — POSIX `os_host_main_loop_wait()` and [`util/main-loop.c:598-640`](https://gitlab.com/qemu-project/qemu/-/blob/master/util/main-loop.c#L598-640) `main_loop_wait()`.
- [`include/qemu/main-loop.h:258-405`](https://gitlab.com/qemu-project/qemu/-/blob/master/include/qemu/main-loop.h#L258-405) — BQL contract, `GLOBAL_STATE_CODE()`, and `BQL_LOCK_GUARD()`.
- [`hmp-commands.hx:70-85`](https://gitlab.com/qemu-project/qemu/-/blob/master/hmp-commands.hx#L70-85) — HMP `exit_preconfig` definition (calls [`monitor/hmp-cmds.c:176-182`](https://gitlab.com/qemu-project/qemu/-/blob/master/monitor/hmp-cmds.c#L176-182)).

### 4.2 Theory & Official References

- Fabrice Bellard, *"QEMU, a Fast and Portable Dynamic Translator"* (USENIX ATC '05), Sections 1-2.
- MIT 6.828 archive *Virtual Machines* lecture notes (Popek-Goldberg & binary translation motivation).
- Top-level directory tour: [`docs/devel/codebase.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/codebase.rst) — Overview of every subsystem folder in QEMU.

---

## 5. Hands-on Lab 1 (Inspecting Live QEMU on macOS)

Set your local QEMU checkout and binary path once in your shell:

```bash
export QEMU_REPO=/path/to/your/qemu
export QEMU_BIN="$QEMU_REPO/build/qemu-system-aarch64"
```

> **Common Pitfall**: Do **not** combine `-nographic` and `-monitor stdio` — QEMU exits immediately with `cannot use stdio by multiple character devices` (because `-nographic` also binds serial to `stdio`). All labs in this course use `-display none -serial none -monitor stdio`.

### Lab 1.1: Compare the ARM64 `virt` Board Under TCG vs HVF

Run each command below. `-S` freezes the guest CPU at startup so you can inspect the assembled machine before executing instructions.

**TCG mode**:
```bash
$QEMU_BIN \
  -M virt -accel tcg -cpu cortex-a57 \
  -display none -serial none -monitor stdio -S
```

**HVF mode**:
```bash
$QEMU_BIN \
  -M virt -accel hvf -cpu host \
  -display none -serial none -monitor stdio -S
```

At the `(qemu)` prompt, run:
```text
info status
info cpus
info qtree
info mtree
info qom-tree /machine
quit
```

**What to observe**:
1. Both modes report `VM status: paused (prelaunch)`.
2. `info cpus` prints `model=cortex-a57` under TCG and `model=host` under HVF, each with its own host `thread_id`.
3. `info qtree` dumps the device tree attached to `main-system-bus` (`platform-bus-device`, `fw_cfg_mem`, 32 `virtio-mmio` slots, etc.).
4. `info mtree` shows `address-space: memory` — note these key physical addresses:
   - `0x00000000 - 0x03ffffff`: `virt.flash0` (64 MiB)
   - `0x04000000 - 0x07ffffff`: `virt.flash1` (64 MiB)
   - `0x08000000 - 0x0800ffff`: `gicv3_dist` (interrupt distributor)
   - `0x09000000 - 0x09000fff`: `pl011` (ARM PrimeCell UART)
   - `0x40000000 - 0x47ffffff`: `mach-virt.ram` (default 128 MiB guest RAM)
5. `info qom-tree /machine` displays the `virt-12.0-machine` QOM hierarchy — the centerpiece of Lecture 2.

---

### Lab 1.2: Trace HVF Stage-2 Memory Mappings

```bash
$QEMU_BIN \
  -M virt -accel hvf -cpu host \
  -display none -serial none -monitor stdio -S \
  -trace hvf_vm_map -trace runstate_set
```

You should immediately see three trace lines similar to:
```text
hvf_vm_map paddr:0x0000000000000000 size:0x04000000 vaddr:0x114130000 flags:0x05/R-X
hvf_vm_map paddr:0x0000000004000000 size:0x04000000 vaddr:0x118134000 flags:0x05/R-X
hvf_vm_map paddr:0x0000000040000000 size:0x08000000 vaddr:0x10c12c000 flags:0x07/RWX
```

Cross-check against `info mtree` from Lab 1.1:
- `paddr` = Guest Physical Address (GPA).
- `vaddr` = Host Virtual Address (HVA) inside the QEMU process.
- HVF maps those three real memory regions directly into hardware Stage-2 page tables. Notice that `pl011` (`0x09000000`) and `gicv3_dist` (`0x08000000`) are **missing** — see Checkpoint Q4!

---

### Lab 1.3: Pause Inside `--preconfig` and Watch the State Machine Advance

```bash
$QEMU_BIN \
  -M virt -accel tcg -cpu cortex-a57 \
  -display none -serial none -monitor stdio --preconfig -S
```

Run these commands in order:
```text
info status
info cpus
info qtree
exit_preconfig
info cpus
info qtree
quit
```

**Expected behavior**:
1. Before `exit_preconfig`, `info status` reports `VM status: paused (prelaunch)`, while `info cpus` and `info qtree` are blocked:
   ```text
   Command 'info cpus' not available until machine initialization has completed.
   Command 'info qtree' not available until machine initialization has completed.
   ```
2. Typing `exit_preconfig` (underscore, HMP command) invokes `qmp_x_exit_preconfig()`, advancing through `PHASE_MACHINE_INITIALIZED` -> `PHASE_MACHINE_READY`.
3. Repeating `info cpus` and `info qtree` now succeeds immediately.

---

### Lab 1.4 (Advanced): Break on `phase_advance` & Thread Handoff in `lldb`

Because `build/qemu-system-aarch64` includes debug symbols, you can step through startup directly with `lldb`:

```bash
lldb -- $QEMU_BIN \
  -M virt -accel tcg -cpu cortex-a57 \
  -display none -serial none -monitor stdio -S
```

Set breakpoints and launch:
```text
b qemu_init
b phase_advance
b qemu_default_main
b qemu_main_loop
run
```

Each time `phase_advance` hits, inspect its argument:
```text
p/d phase
p phase
c
```
Match the integer values against `MachineInitPhase` (1 = `PHASE_MACHINE_CREATED`, 2 = `PHASE_ACCEL_CREATED`, 3 = `PHASE_LATE_BACKENDS_CREATED`, 4 = `PHASE_MACHINE_INITIALIZED`, 5 = `PHASE_MACHINE_READY`).

When stopped inside `qemu_main_loop`, run:
```text
thread list
bt 5
```
You should see at least three key threads:
- **Main thread (thread #1)**: inside `os_darwin_cfrunloop_main` / `CFRunLoopRun`.
- **`qemu_main` thread**: stopped at `qemu_main_loop`.
- **CPU #0 thread**: already created and waiting because of `-S`.

Continue with `c` and type `quit` in the QEMU Monitor to exit.

---

## 6. Recitation / Checkpoints

Think through each question first before expanding the reference answer.

### Q1. Ordering Invariant: Why must `configure_accelerators()` sit between `qemu_create_machine()` and `qemu_create_late_backends()`?

<details>
<summary>Show reference answer</summary>

1. `configure_accelerators()` reads machine properties (such as `kernel-irqchip`), so it must run after `qemu_create_machine()` and `qemu_apply_machine_options()`.
2. Accelerator setup registers compatibility properties via `object_set_accelerator_compat_props()`. Any QOM object created earlier misses both global properties and compat properties.
3. Objects that depend on those properties — including late memory backends, `migration_object_init()`, and board devices — must wait until after `PHASE_ACCEL_CREATED`. See [`system/vl.c:3821-3862`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/vl.c#L3821-3862).

</details>

### Q2. macOS Deadlock Drill: What happens if you delete `bql_unlock()` and `replay_mutex_unlock()` at [`system/main.c:83-84`](https://gitlab.com/qemu-project/qemu/-/blob/master/system/main.c#L83-84)?

<details>
<summary>Show reference answer</summary>

The main thread acquired the BQL during `qemu_init()`. Without releasing it, the main thread enters `CFRunLoopRun()` permanently holding both locks. Meanwhile, the newly spawned `qemu_main` thread immediately calls `replay_mutex_lock()` and `bql_lock()`, deadlocking forever — QEMU hangs completely with an unresponsive Monitor and stalled vCPUs.

</details>

### Q3. Latency Analysis: If an emulated device FD callback blocks for 500 ms inside `glib_pollfds_poll()`, what cascades across the VM?

<details>
<summary>Show reference answer</summary>

In `os_host_main_loop_wait()`, `glib_pollfds_poll()` runs *after* `bql_lock()` has been re-acquired. So for the entire 500 ms, **`qemu_main` holds the BQL**, causing:
1. **Monitor / QMP and all timers stall**: `qemu_clock_run_all_timers()` and every other FD event sit queued behind the blocking callback.
2. **MMIO-exiting vCPUs freeze**: Any vCPU thread that exits guest execution and needs the BQL blocks for the remainder of the 500 ms.
3. **Only pure compute inside the guest keeps running** until its next BQL-requiring exit. This is why high-throughput devices offload polling to `IOThread`s and coroutines (Lecture 7).

</details>

### Q4. Address-Space Mystery: In Lab 1.2, why did `hvf_vm_map` map `virt.flash0`, `virt.flash1`, and `mach-virt.ram`, yet omit `pl011` (`0x09000000`) and `gicv3_dist` (`0x08000000`)?

<details>
<summary>Show reference answer</summary>

`hvf_vm_map` only maps **real memory regions** (RAM / ROM / romd) into Stage-2 page tables so guest reads and writes hit host DRAM directly with zero VMExits. `pl011` and `gicv3_dist` are pure **MMIO regions** backed by C read/write callbacks rather than raw memory bytes. Leaving them unmapped in Stage-2 forces a hardware Stage-2 Data Abort (VMExit) on access, letting HVF hand the faulting GPA, direction, and data back to QEMU userspace to invoke `MemoryRegionOps`. We will unpack this fully in Lectures 3 and 6.

</details>

### Q5. Concept Check: Both `-S` and `--preconfig` make QEMU "wait at startup". What is the exact difference?

<details>
<summary>Show reference answer</summary>

They pause **two completely different state machines**:
- `--preconfig` stops **`MachineInitPhase` at `PHASE_LATE_BACKENDS_CREATED`**: board initialization (`machine_class->init`), CPUs, buses, and `-device` objects **do not exist yet**, so `info cpus` and `info qtree` are rejected until `exit_preconfig` (HMP) or `x-exit-preconfig` (QMP) runs.
- `-S` stops **`RunState` at `RUN_STATE_PRELAUNCH`** (`paused (prelaunch)`): `MachineInitPhase` has already reached **`PHASE_MACHINE_READY`** — the board, `hvf_vm_map` mappings, vCPU threads, and devices are all built; QEMU simply skips calling `qmp_cont(NULL)`.

</details>

### Q6. Architecture Tradeoff: Why did Google (`crosvm`) and AWS (`Firecracker`) build new Rust VMMs instead of trimming down QEMU? What remains QEMU's irreplaceable moat?

<details>
<summary>Show reference answer</summary>

**Why build new lightweight Rust VMMs**:
1. **TCB & legacy baggage**: QEMU carries decades of legacy buses/devices (BIOS, IDE, old PCI bridges). Even with stripped configs, core infrastructure (QOM, migration, state machines, BQL) remains substantial.
2. **Memory safety & process sandboxing**: Parsing untrusted guest I/O in C invites bounds/UAF bugs. `crosvm` was architected from day one around **Rust memory safety + one process per device + strict `seccomp` policies**.
3. **Modern subset only**: Supporting only KVM + VirtIO (`Firecracker` drops PCI altogether for VirtIO-MMIO) cuts code size and complexity by an order of magnitude.

**QEMU's enduring moat**:
1. **TCG cross-architecture dynamic binary translation** (running x86/RISC-V/MIPS/Cortex-M on Apple Silicon or emulating novel ISAs).
2. **Unmatched hardware, firmware, and legacy OS compatibility** (embedded SoC models, Windows, enterprise workloads).
3. **Battle-tested enterprise features** (complex live migration, VFIO passthrough, rich storage stack, mature QMP ecosystem), while progressively adopting Rust in [`rust/`](https://gitlab.com/qemu-project/qemu/-/tree/master/rust).

</details>

---

## Next Lecture Preview

**Lecture 2: QOM & qdev — Building a Virtual Motherboard in C**
We will dissect [`hw/arm/virt.c`](https://gitlab.com/qemu-project/qemu/-/blob/master/hw/arm/virt.c) line by line to see how QEMU implements a GObject-inspired object system in pure C (type registration, inheritance, interfaces, properties, reference counting), and how a `virt` motherboard wires together CPUs, RAM, PL011, GICv3, and VirtIO-MMIO slots from `object_new` through `realize`.
