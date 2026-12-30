# Capstone Case Study: Virtualizing "Pixel Phone + Pixel Buds"

> **Course Placement**: CS 290Q Capstone · **Prerequisites: Lectures 1-7**
> **Why hold this until after Lecture 7?** Fully reasoning about a heterogeneous phone + earbud virtualization setup requires combining QOM/board modeling, MMIO peripheral emulation, TCG cross-arch translation and real-time clock drift, HVF/KVM acceleration, and VirtIO (`virtio-bt`) host-guest transports.

---

## Prerequisites Map (Why Lectures 1-7 Come First)

| Prerequisite Lecture | What It Unlocks in This Case Study |
| :--- | :--- |
| **Lec 1**: Virtualization Landscape, Event Loop & BQL | Why `crosvm` and QEMU split the stack, and how main-loop / BQL blocking causes real-time Bluetooth audio jitter |
| **Lec 2**: QOM & qdev | Structural contrast between a standard `virt` phone motherboard and a custom embedded MCU board |
| **Lec 3**: `MemoryRegion` & MMIO Dispatch | Why undocumented proprietary SoC peripheral registers are the main firmware-emulation bottleneck (often called *HALucination*) |
| **Lec 4-5**: TCG Frontend, Backend & SoftMMU | How `qemu-system-arm` executes Cortex-M earbud firmware cross-architecture, and why slow TCG causes clock drift against wall time |
| **Lec 6**: HVF / KVM Hardware Acceleration | How the Cuttlefish Android guest executes natively with Stage-2 / EPT page tables |
| **Lec 7**: Devices, IRQs & **VirtIO / IOThread** | How **`virtio-bt`** and Virtqueues decouple the Android Bluetooth stack from host-side **`RootCanal`** |

---

## Executive Summary

> **Yes in theory — but the phone and the earbuds must NOT use the same virtualization technology.**
> - **Pixel Phone side**: Well-suited to **Cuttlefish (default `crosvm`, or optional `QEMU` backend)** running full Android.
> - **Pixel Buds side**: **Cannot run earbud firmware on `crosvm`**. Depending on fidelity goals, use **protocol-level emulation (`RootCanal` / `Bumble`)** or **cross-arch MCU firmware emulation (`QEMU TCG` / `Renode`)**.
> - **Virtual "wireless air" between them**: Bridged in host userspace by AOSP **`RootCanal`** (virtual Bluetooth controller + Link Layer router).

---

## 1. Architecture Breakdown & End-to-End Pipeline

Modern True Wireless Stereo (TWS) earbuds (like Pixel Buds) are fundamentally different hardware from smartphones: a phone runs full Linux/Android on high-performance application cores with ARMv8 EL2/KVM and VirtIO, whereas earbuds run bare-metal or RTOS firmware on an **ultra-low-power wireless MCU / audio SoC** (typically a Cortex-M-class microcontroller, dedicated audio DSP, embedded flash, sensors, and a 2.4 GHz Bluetooth radio).

The clean engineering cut is at **HCI / Link Layer** — connect both virtual endpoints to a shared host Bluetooth switch:

```mermaid
flowchart LR
    subgraph Phone["Virtual Pixel Phone (Cuttlefish)"]
        AOS["Android Guest\n(Bluetooth Stack / Fast Pair /\nA2DP / HFP / LE Audio)"]
        VBT["virtio-bt Driver"]
        VMM["Cuttlefish VMM\n(crosvm or QEMU + KVM)"]
        AOS --> VBT --> VMM
    end

    subgraph Air["Host Virtual 'Wireless Air'"]
        RC["AOSP RootCanal\n(Virtual BT Controller + Link Layer Router)"]
    end

    subgraph Buds["Virtual Pixel Buds (Choose Fidelity Level)"]
        L1["Level 1: Protocol Twin\n(RootCanal Peripheral / Google Bumble)\nBLE Adv, Fast Pair, A2DP/HFP/LC3"]
        L2["Level 2: MCU Firmware Emulation\n(QEMU TCG Cortex-M / Renode)\nRTOS/bare-metal firmware + UART/HCI"]
        L3["Level 3: DSP / RF / Acoustics\n(DSP Sim / SystemC / RTL / HIL)\nANC, us-level L/R sync, 2.4 GHz fading"]
    end

    VMM -- "HCI over virtio-bt" --> RC
    RC <-- "Link Layer / TCP HCI" --> L1
    RC <-- "HCI / UART Bridge" --> L2
    RC -. "Beyond general VMMs" .- L3
```

The three fidelity tiers on the earbud side represent distinct engineering tradeoffs:

1. **Level 1: Protocol-Level Behavioral Twin (Most practical; no second VM needed)**
   Use a **`RootCanal` virtual peripheral** or **Google Bumble** (Python Bluetooth stack) on the host to emit BLE advertisements, complete **Google Fast Pair Service (GFPS)** handshakes, report battery levels, and exchange **A2DP / HFP / LE Audio (LC3)** control and audio frames. For Android Bluetooth framework, app, and Settings development, this covers the vast majority of CI and debugging needs with minimal overhead.
2. **Level 2: MCU Firmware Emulation (Running the real earbud firmware binary)**
   When testing the earbud's own RTOS/bare-metal firmware (state machines, OTA updates, I2C/SPI sensors, protocol-stack bugs), run a cross-arch MCU emulator and bridge its virtual UART/HCI to `RootCanal`:
   - **Why QEMU TCG (`qemu-system-arm`) or Renode — and NOT `crosvm`?**
     A Cortex-M earbud MCU has **no Linux kernel, no ARMv8 EL2/KVM virtualization extensions, and no VirtIO devices**. `crosvm` assumes KVM + standard VirtIO and has neither a **TCG cross-arch translator** nor bare-metal Cortex-M peripheral/NVIC models.
   - **QEMU TCG vs Renode**: Both can emulate Cortex-M firmware. **Renode** excels at scripted multi-node wireless MCU setups and fine-grained peripheral mocks; **QEMU** has broader ISA coverage and mature ARM board models.
3. **Level 3: Proprietary DSP + RF / Acoustic Physics (Outside general-purpose VMMs)**
   ANC (Active Noise Cancellation) algorithms on proprietary audio DSPs, microsecond-level dual-earbud clock synchronization, real 2.4 GHz RF multipath fading/interference, and in-ear acoustic feedback loops lie beyond QEMU and `crosvm`. They require vendor DSP simulators, SystemC/RTL simulation, or **Hardware-in-the-Loop (HIL)** test rigs.

---

## 2. Layered Feasibility Matrix

| Layer / Test Goal | Recommended Stack | Feasibility | Primary Bottleneck |
| :--- | :--- | :---: | :--- |
| **OS & BT Control Plane** (pairing, Fast Pair, battery, case open/close, policy) | Cuttlefish (`crosvm` / `QEMU`) + `virtio-bt` + `RootCanal` / `Bumble` | **High** (widely used in CI) | Closed-source vendor extensions (e.g. proprietary phone hardware like Tensor/Titan M2 dependencies) |
| **Audio Codecs & Streaming** (A2DP, HFP, LE Audio / LC3) | Cuttlefish + `RootCanal` + virtual audio sink (loopback / file capture) | **Medium-High** | Real-time clock drift and buffer underrun/overrun when virtual time lags wall time |
| **Earbud MCU Firmware & OTA** (RTOS logic, drivers, stack bug repro) | `QEMU TCG` (`qemu-system-arm`) or `Renode` bridged to `RootCanal` | **Medium** | **Undocumented proprietary SoC peripherals**, requiring stubs or reverse-engineered models (*HALucination*) |
| **Proprietary DSP / RF / Acoustics** (ANC quality, spatial audio, real RF loss, power) | Vendor DSP sim / SystemC / RTL / Hardware-in-the-Loop (HIL) | **Low** (not suited to general VMMs) | No physical acoustic/RF medium; closed proprietary DSP instruction sets |

---

## 3. Course-Wide Synthesis

1. **Validating the VMM split (Lec 1 & Lec 4-6)**: Inside the very same phone+earbuds product, the phone (same-arch Linux + VirtIO) hits the sweet spot of **`crosvm` / QEMU+KVM**, while the earbud (heterogeneous bare-metal MCU) hits the sweet spot of **QEMU TCG / Renode**. That is why lightweight Rust VMMs and universal emulators coexist long-term.
2. **Choosing the right abstraction boundary (Lec 2, Lec 3 & Lec 7)**: Never start by brute-force simulating 2.4 GHz radio waves. AOSP cuts cleanly at **HCI / Link Layer** (`virtio-bt` <-> `RootCanal`), trading intractable physics modeling for a standard Virtqueue transport and clean protocol router.
3. **Time models & event loops (Lec 1, Lec 5 & Lec 7)**: Bluetooth audio (especially A2DP and LE Audio isochronous channels) is jitter-sensitive. If a host event loop or **BQL** stalls on a blocking callback, or if pure-software **TCG** runs slower than real wall-clock time, the virtual clocks drift apart — causing audio dropouts, supervision timeouts, or dropped links.
