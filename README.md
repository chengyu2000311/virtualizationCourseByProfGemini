# CS 290Q: QEMU Architecture & Virtualization Engineering

> **Live Course Portal**: [https://chengyu2000311.github.io/virtualizationCourseByProfGemini/](https://chengyu2000311.github.io/virtualizationCourseByProfGemini/)
>
> **Course Overview**: A self-paced, university-style systems course (modeled on MIT 6.828 / 6.1810 and Stanford graduate OS seminars) covering **QEMU internals and virtualization engineering**. Classical virtualization theory is paired line-by-line with QEMU `11.2.50` internals and hands-on labs tailored for Apple Silicon macOS.

---

## 1. Local Lab Environment

| Item | Details |
| :--- | :--- |
| **Host Machine** | macOS (`arm64` / Apple Silicon) |
| **QEMU Source Tree** | [upstream `qemu-project/qemu`](https://gitlab.com/qemu-project/qemu) (reference snapshot `11.2.50`, commit `v11.2.0-562-ga8576ec53c`) |
| **Pre-built Binary** | `<QEMU_REPO>/build/qemu-system-aarch64` (Mach-O 64-bit `arm64`, full `debug` symbols) |
| **Enabled Accelerators** | `hvf` (Apple Hypervisor.framework), `tcg` (Tiny Code Generator) |
| **Debugger** | `/usr/bin/lldb` |

### Directory Layout

```text
./
├── index.html                                 # Interactive web portal (local file:// or GitHub Pages)
├── build_site.py                              # Markdown -> web/course-data.js generator (stdlib Python 3)
├── web/                                       # Styles, UI logic, and generated data bundle
│   ├── styles.css
│   ├── app.js
│   └── course-data.js
├── README.md                                  # Course syllabus (this file)
└── lectures/
    ├── lecture-01-slides.md                   # Lecture 1 slide deck (default web view)
    ├── lecture-01-overview-and-boot.md        # Lecture 1 full notes (Notes mode)
    ├── lecture-02-slides.md                   # Lecture 2 slide deck
    ├── lecture-02-qom-and-qdev.md             # Lecture 2 full notes
    ├── lecture-03-slides.md                   # Lecture 3 slide deck
    ├── lecture-03-memory-subsystem.md         # Lecture 3 full notes
    ├── lecture-04-slides.md                   # Lecture 4 slide deck
    ├── lecture-04-tcg-frontend-and-ir.md      # Lecture 4 full notes
    ├── lecture-05-slides.md                   # Lecture 5 slide deck
    ├── lecture-05-tcg-backend-softmmu.md      # Lecture 5 full notes
    ├── lecture-06-slides.md                   # Lecture 6 slide deck
    ├── lecture-06-hvf-and-kvm.md              # Lecture 6 full notes
    ├── lecture-07-slides.md                   # Lecture 7 slide deck
    ├── lecture-07-devices-irq-virtio.md       # Lecture 7 full notes
    ├── lecture-08-slides.md                   # Lecture 8 slide deck
    ├── lecture-08-observability-and-qtest.md  # Lecture 8 full notes
    └── capstone-pixel-phone-buds.md           # Capstone case study (Unlocked: Lec 1-7 complete!)
```

> **How to Use**:
> - **Web Portal (recommended)**: Visit the live site at [https://chengyu2000311.github.io/virtualizationCourseByProfGemini/](https://chengyu2000311.github.io/virtualizationCourseByProfGemini/), or open [`./index.html`](./index.html) directly in your browser (works offline over `file://`, zero CORS issues; progress and notes persist in `localStorage`). Lectures default to **Slides mode** with a 1-click toggle to full **Notes mode**.
> - **Local VS Code Deep Links**: Source chips link to upstream QEMU GitLab by default. To jump straight to your local QEMU checkout in VS Code, click **`⚙ Path`** in the web portal footer (stored only in your browser's `localStorage`), or rebuild with `QEMU_REPO=/path/to/your/qemu python3 build_site.py`.
> - **Markdown Readers**: You can also open this folder in **Obsidian** or **VS Code** (with Mermaid preview). Keep this course repository separate from your QEMU git checkout so your QEMU working tree stays clean.

---

## 2. Standard Format per Lecture

Every lecture includes:

1. **Slides Deck (default view)**: Concise, scannable university-lecture slides with collapsible speaker notes, keyboard navigation (`←`/`→`/`Space`/`G`/`N`/`F`), and an embedded interactive widget.
2. **Full Lecture Notes**: Deep-dive written reference with Mermaid architecture/sequence diagrams and exact `file:line` source walkthroughs.
3. **Required Reading**: Classic papers, university course references, and upstream QEMU source reading anchors.
4. **Hands-on Lab**: Verified reproducible experiments using `$QEMU_BIN` (Monitor, `--trace`, `--preconfig`, bare-metal AArch64 payloads, `lldb`, `qtest`).
5. **Recitation / Checkpoints**: 4-6 conceptual questions with collapsible reference answers.

---

## 3. Reference University Courses & Papers

| Source | Coverage | Role in This Course |
| :--- | :--- | :--- |
| **MIT 6.1810 / 6.828**<br>[6.1810 Home](https://pdos.csail.mit.edu/6.1810/) · [6.828 Archive](https://pdos.csail.mit.edu/6.828/) | xv6/JOS labs and classic *Virtual Machines* lectures (Popek-Goldberg, Trap-and-Emulate, binary translation, Shadow Page Tables) | Build intuition for the OS <-> Hardware <-> VMM boundary and QEMU/GDB workflows |
| **UCB CS162** ([cs162.org](https://cs162.org)) | OS abstractions, privilege transitions, virtual memory, and interrupts | Solidify page tables (GVA -> GPA -> HPA) and trap mechanics |
| **Stanford CS140 / CS111** & **CMU 15-410** | Systems kernel engineering, protection rings, context switching, and isolation | Background for system calls, scheduling, and memory protection |
| **IIT Bombay CS695: Virtualization and Cloud Computing**<br>[Course Home](https://www.cse.iitb.ac.in/~mythili/virtcc/) | **Closest public university course to KVM + QEMU engineering** (CPU, memory, and I/O virtualization) | Fill the hypervisor engineering gap left by standard undergraduate OS courses |

### Seminal Papers & Official Videos

- **Popek & Goldberg (1974)**, *"Formal Requirements for Virtualizable Third Generation Architectures"*, Communications of the ACM — The three formal requirements and trap-and-emulate condition.
- **Adams & Agesen (2006)**, *"A Comparison of Software and Hardware Techniques for x86 Virtualization"*, ASPLOS '06 — Classic comparison of binary translation vs first-generation hardware virtualization.
- **Fabrice Bellard (2005)**, *"QEMU, a Fast and Portable Dynamic Translator"*, USENIX ATC '05 — Original QEMU architecture and dynamic translation design.
- **QEMU Dev Starter Guide Videos** (also listed in [`docs/devel/codebase.rst`](https://gitlab.com/qemu-project/qemu/-/blob/master/docs/devel/codebase.rst)):
  - [General overview](https://www.youtube.com/watch?v=OCBLTMKLGAk)
  - [System mode](https://www.youtube.com/watch?v=jrZ56K3Sl_k)

---

## 4. Course Schedule (All 8 Lectures + Capstone Published)

| Status | Lecture | Topic | Core Source & Doc Anchors |
| :---: | :---: | :--- | :--- |
| `[x]` | **Lec 1** | [Virtualization Landscape, QEMU Boot State Machine, Event Loop & BQL](./lectures/lecture-01-overview-and-boot.md) ([Slides](./lectures/lecture-01-slides.md)) | `system/main.c`, `system/vl.c`, `system/runstate.c`, `util/main-loop.c` |
| `[x]` | **Lec 2** | [QOM & qdev: Building a Virtual Motherboard in C](./lectures/lecture-02-qom-and-qdev.md) ([Slides](./lectures/lecture-02-slides.md)) | `qom/object.c`, `hw/core/qdev.c`, `hw/arm/virt.c`, `docs/devel/qom.rst` |
| `[x]` | **Lec 3** | [Memory Subsystem & MMIO Dispatch](./lectures/lecture-03-memory-subsystem.md) ([Slides](./lectures/lecture-03-slides.md)) | `include/system/memory.h`, `system/memory.c`, `system/physmem.c` |
| `[x]` | **Lec 4** | [TCG Dynamic Binary Translation (Part 1): Frontend & IR](./lectures/lecture-04-tcg-frontend-and-ir.md) ([Slides](./lectures/lecture-04-slides.md)) | `accel/tcg/translator.c`, `accel/tcg/translate-all.c`, `target/arm/tcg/` |
| `[x]` | **Lec 5** | [TCG Dynamic Binary Translation (Part 2): Backend, SoftMMU & MTTCG](./lectures/lecture-05-tcg-backend-softmmu.md) ([Slides](./lectures/lecture-05-slides.md)) | `tcg/tcg.c`, `accel/tcg/cpu-exec.c`, `accel/tcg/cputlb.c`, `tcg/aarch64/` |
| `[x]` | **Lec 6** | [Hardware-Assisted Virtualization: HVF (macOS) vs KVM (Linux)](./lectures/lecture-06-hvf-and-kvm.md) ([Slides](./lectures/lecture-06-slides.md)) | `accel/hvf/`, `target/arm/hvf/hvf.c`, `accel/kvm/kvm-all.c` |
| `[x]` | **Lec 7** | [Devices, Interrupts (GIC/IRQ), VirtIO & IOThread Concurrency](./lectures/lecture-07-devices-irq-virtio.md) ([Slides](./lectures/lecture-07-slides.md)) | `hw/char/pl011.c`, `hw/intc/arm_gicv3.c`, `hw/virtio/`, `iothread.c` |
| `[x]` | **Lec 8** | [Observability, Custom MMIO Device & `qtest`](./lectures/lecture-08-observability-and-qtest.md) ([Slides](./lectures/lecture-08-slides.md)) | `hw/misc/edu.c`, `hw/misc/pvpanic-mmio.c`, `tests/qtest/` |
| `[x]` | **Capstone** | [**Case Study: Virtualizing "Pixel Phone + Pixel Buds"**](./lectures/capstone-pixel-phone-buds.md) (Unlocked — Lec 1-7 complete!) | `virtio-bt`, `RootCanal`, `Bumble`, `TCG`, `HVF/KVM` |

---

## 5. Course Status

- **Complete**: All **8 lectures** (Slides + Notes + Verified Labs + Checkpoints + 11 interactive widgets) and the **Capstone Case Study** are published!
