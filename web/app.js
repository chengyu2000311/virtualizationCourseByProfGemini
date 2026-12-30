/* CS 290Q Local Study Portal — Pure Vanilla JS (file:// & http:// safe)
 * Default Lecture View: Slides Mode (1-click toggle to full Notes Mode)
 * Capstone Case Study: Prerequisite-gated after Lectures 1-7
 */
(function () {
  "use strict";

  const DATA = window.QEMU_COURSE_DATA;
  const STORAGE_KEY = "cs290q_state_v1";

  const DEFAULT_STATE = {
    theme: "light",
    lectureViewMode: "slides", // "slides" (default) | "notes"
    slideIndex: 0,
    showSpeakerNotes: false,
    capstonePreviewUnlocked: false,
    localQemuRepo: "",
    labs: {},
    readings: {},
    checkpoints: {},
    notes: {},
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      return {
        theme: parsed.theme === "dark" ? "dark" : "light",
        lectureViewMode: parsed.lectureViewMode === "notes" ? "notes" : "slides",
        slideIndex: Number.isInteger(parsed.slideIndex) ? parsed.slideIndex : 0,
        showSpeakerNotes: !!parsed.showSpeakerNotes,
        capstonePreviewUnlocked: !!parsed.capstonePreviewUnlocked,
        localQemuRepo: typeof parsed.localQemuRepo === "string" ? parsed.localQemuRepo.trim().replace(/\/+$/, "") : "",
        labs: parsed.labs || {},
        readings: parsed.readings || {},
        checkpoints: parsed.checkpoints || {},
        notes: parsed.notes || {},
      };
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  function getActiveLocalQemuRepo() {
    return (state.localQemuRepo || (DATA && DATA.qemuRepo) || "").trim().replace(/\/+$/, "");
  }

  function resolveQemuLink(relPath, line, kind) {
    const cleanRel = String(relPath || "").replace(/^\/+/, "");
    const cleanLine = line ? String(line) : "";
    const k = kind === "tree" ? "tree" : "blob";
    const localRepo = getActiveLocalQemuRepo();
    if (localRepo) {
      const fullPath = `${localRepo}/${cleanRel}${cleanLine ? `:${cleanLine}` : ""}`;
      return {
        href: `vscode://file${fullPath}`,
        target: "",
        label: "VS Code",
        title: `Open in VS Code: ${fullPath}`,
        copyText: fullPath,
      };
    }
    const upstream = `https://gitlab.com/qemu-project/qemu/-/${k}/master/${cleanRel}${cleanLine ? `#L${cleanLine}` : ""}`;
    const relCopy = `${cleanRel}${cleanLine ? `:${cleanLine}` : ""}`;
    return {
      href: upstream,
      target: "_blank",
      label: "GitLab",
      title: `View on upstream QEMU GitLab: ${relCopy}`,
      copyText: relCopy,
    };
  }

  function hydrateSourceChips(root) {
    if (!root) return;
    root.querySelectorAll("a[data-qemu-rel]").forEach((a) => {
      const info = resolveQemuLink(
        a.getAttribute("data-qemu-rel"),
        a.getAttribute("data-qemu-line"),
        a.getAttribute("data-qemu-kind")
      );
      a.setAttribute("href", info.href);
      a.setAttribute("title", info.title);
      if (info.target) {
        a.setAttribute("target", info.target);
        a.setAttribute("rel", "noopener noreferrer");
      } else {
        a.removeAttribute("target");
        a.removeAttribute("rel");
      }
    });
    root.querySelectorAll("button[data-qemu-rel]").forEach((btn) => {
      const info = resolveQemuLink(
        btn.getAttribute("data-qemu-rel"),
        btn.getAttribute("data-qemu-line"),
        "blob"
      );
      btn.setAttribute("data-copy-text", info.copyText);
      btn.setAttribute("title", `Copy path: ${info.copyText}`);
    });
  }

  let state = loadState();
  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* ignore quota errors */
    }
  }

  function applyTheme(theme) {
    state.theme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    const btn = document.getElementById("theme-toggle");
    if (btn) btn.textContent = state.theme === "dark" ? "☀ Light" : "☾ Dark";
    saveState();
    renderMermaidDiagrams(true);
  }

  function showToast(msg) {
    let el = document.getElementById("toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "toast";
      el.className = "toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove("show"), 1800);
  }

  function copyText(text, msg) {
    const done = () => showToast(msg || "Copied to clipboard");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, cb) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      cb();
    } catch {
      showToast("Copy failed — please copy manually");
    }
    document.body.removeChild(ta);
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getLec1() {
    return (DATA && DATA.lectures && DATA.lectures[0]) || null;
  }

  function getProgressStats() {
    const lec = getLec1();
    if (!lec) return { done: 0, total: 1, pct: 0, labDone: 0, labTotal: 0, readDone: 0, readTotal: 0, cpDone: 0, cpTotal: 0 };
    const labTotal = lec.labs.items.length;
    const readTotal = lec.readingItems.length;
    const cpTotal = lec.checkpoints.length;
    const labDone = lec.labs.items.filter((x) => state.labs[x.id]).length;
    const readDone = lec.readingItems.filter((x) => state.readings[x.id]).length;
    const cpDone = lec.checkpoints.filter((x) => state.checkpoints[x.id]).length;
    const done = labDone + readDone + cpDone;
    const total = Math.max(1, labTotal + readTotal + cpTotal);
    return {
      done,
      total,
      pct: Math.round((done / total) * 100),
      labDone,
      labTotal,
      readDone,
      readTotal,
      cpDone,
      cpTotal,
    };
  }

  function updateSidebarProgress() {
    const p = getProgressStats();
    const pctEl = document.getElementById("sidebar-progress-pct");
    const fillEl = document.getElementById("sidebar-progress-fill");
    const labPill = document.getElementById("nav-pill-lab");
    const cpPill = document.getElementById("nav-pill-cp");
    const modePill = document.getElementById("nav-pill-mode");
    const capPill = document.getElementById("nav-pill-capstone");
    if (pctEl) pctEl.textContent = `${p.done}/${p.total} (${p.pct}%)`;
    if (fillEl) fillEl.style.width = `${p.pct}%`;
    if (labPill) labPill.textContent = `${p.labDone}/${p.labTotal}`;
    if (cpPill) cpPill.textContent = `${p.cpDone}/${p.cpTotal}`;
    if (modePill) modePill.textContent = state.lectureViewMode === "slides" ? "Slides" : "Notes";
    if (capPill && DATA.capstone) {
      capPill.textContent = `Prereq ${DATA.capstone.prereqMetCount}/${DATA.capstone.prereqs.length}`;
    }
  }

  /* =========================================================
   * Interactive Widgets Data & Renderers
   * ======================================================= */

  const ECO_ITEMS = [
    {
      name: "QEMU (TCG)",
      cats: ["all", "dbt"],
      lang: "C / Rust",
      mech: "Dynamic binary translation (JIT) + SoftMMU",
      crossArch: "Yes",
      scene: "Cross-arch dev, embedded emulation, Cortex-M firmware, legacy OS",
      rel: "Universal baseline emulator",
    },
    {
      name: "QEMU (KVM / HVF)",
      cats: ["all", "native"],
      lang: "C / Rust",
      mech: "Hardware-accelerated CPU + userspace device models",
      crossArch: "Same-arch",
      scene: "General cloud VMs, VFIO passthrough, live migration, Android Ranchu",
      rel: "General-purpose VMM workhorse",
    },
    {
      name: "crosvm",
      cats: ["all", "light"],
      lang: "Rust",
      mech: "KVM/pKVM + multi-process device sandbox + seccomp",
      crossArch: "Same-arch",
      scene: "ChromeOS, Android Cuttlefish, Android AVF/pKVM",
      rel: "Direct competitor (same-arch + VirtIO)",
    },
    {
      name: "Firecracker",
      cats: ["all", "light"],
      lang: "Rust",
      mech: "KVM + minimal VirtIO-MMIO (no PCI or BIOS)",
      crossArch: "Same-arch",
      scene: "Serverless microVMs (AWS Lambda / Fargate)",
      rel: "Targeted alternative (extreme cold-start & density)",
    },
    {
      name: "Cloud Hypervisor",
      cats: ["all", "light"],
      lang: "Rust",
      mech: "KVM/MSHV + modern VirtIO-PCI + rust-vmm",
      crossArch: "Same-arch",
      scene: "Modern cloud-native Linux VMs, hotplug, migration",
      rel: "Direct competitor (cloud VM subset)",
    },
    {
      name: "Apple Virtualization.framework",
      cats: ["all", "native"],
      lang: "Swift / Obj-C",
      mech: "High-level VMM wrapping HVF + built-in VirtIO devices",
      crossArch: "Same-arch",
      scene: "OrbStack, UTM, vfkit (distinct from low-level HVF)",
      rel: "Platform-native high-level alternative",
    },
    {
      name: "Xen / ESXi / Hyper-V",
      cats: ["all", "native"],
      lang: "C / C++",
      mech: "Type-1 bare-metal hypervisor",
      crossArch: "Same-arch",
      scene: "Enterprise private & public clouds",
      rel: "Peer layer (Xen historically reused QEMU devices)",
    },
    {
      name: "Docker / OCI Containers",
      cats: ["all", "container"],
      lang: "Go / C",
      mech: "Shared host kernel (namespaces + cgroups)",
      crossArch: "No (needs binfmt+QEMU)",
      scene: "Microservices (on macOS runs inside a hidden Linux VM)",
      rel: "Complementary layer (not a hardware VM)",
    },
    {
      name: "gVisor",
      cats: ["all", "container"],
      lang: "Go",
      mech: "Userspace kernel intercepting application syscalls",
      crossArch: "No",
      scene: "High-security multi-tenant container sandboxes",
      rel: "Middle ground (no full guest kernel)",
    },
    {
      name: "SEV-SNP / TDX / ARM CCA & pKVM",
      cats: ["all", "conf"],
      lang: "Silicon + FW + VMM",
      mech: "Hardware memory encryption; host outside trust boundary",
      crossArch: "Same-arch",
      scene: "Confidential cloud computing, Android AVF protected VMs",
      rel: "Security frontier (both QEMU & crosvm evolving)",
    },
  ];

  function createEcoWidget() {
    const wrap = document.createElement("div");
    wrap.className = "widget-card";
    const filters = [
      { id: "all", label: "All (10)" },
      { id: "dbt", label: "Cross-Arch DBT" },
      { id: "light", label: "Lightweight Rust VMMs" },
      { id: "native", label: "Platform & Type-1" },
      { id: "container", label: "Containers & Sandboxes" },
      { id: "conf", label: "Confidential & Edge" },
    ];
    let active = "all";
    function draw() {
      const items = ECO_ITEMS.filter((it) => active === "all" || it.cats.includes(active));
      wrap.innerHTML = `
        <div class="widget-head">
          <div>
            <div class="widget-tag">Interactive Map · 1.4</div>
            <div class="widget-title">Virtualization Landscape Filter (QEMU vs crosvm & Peers)</div>
          </div>
        </div>
        <div class="pill-bar">
          ${filters.map((f) => `<button type="button" class="filter-pill ${f.id === active ? "active" : ""}" data-eco="${f.id}">${f.label}</button>`).join("")}
        </div>
        <div class="eco-grid">
          ${items
            .map(
              (it) => `
            <div class="eco-item">
              <div class="eco-item-top">
                <span class="eco-name">${escapeHtml(it.name)}</span>
                <span class="eco-lang">${escapeHtml(it.lang)}</span>
              </div>
              <div class="eco-desc"><strong>Mechanism:</strong> ${escapeHtml(it.mech)} · <strong>Cross-arch:</strong> ${escapeHtml(it.crossArch)}</div>
              <div class="eco-desc"><strong>Use cases:</strong> ${escapeHtml(it.scene)}</div>
              <div class="eco-rel">→ ${escapeHtml(it.rel)}</div>
            </div>`
            )
            .join("")}
        </div>`;
      wrap.querySelectorAll("[data-eco]").forEach((btn) => {
        btn.addEventListener("click", () => {
          active = btn.getAttribute("data-eco");
          draw();
        });
      });
    }
    draw();
    return wrap;
  }

  const INIT_PHASES = [
    {
      num: 0,
      name: "PHASE_NO_MACHINE",
      short: "NO_MACHINE",
      site: "Process entry state",
      relPath: "include/hw/core/qdev.h",
      line: "1129",
      desc: "qemu_init() starts, initializes core subsystems, acquires the initial BQL, and runs two-pass CLI parsing (Pass 1 checks -no-user-config).",
      accel: "NULL",
      infoCpus: false,
      preconfig: false,
      note: "current_machine is still NULL",
    },
    {
      num: 1,
      name: "PHASE_MACHINE_CREATED",
      short: "MACHINE_CREATED",
      site: "system/vl.c:3819",
      relPath: "system/vl.c",
      line: "3819",
      desc: "qemu_create_machine() finishes and legacy/modern machine options are applied; ready to configure accelerators.",
      accel: "NULL",
      infoCpus: false,
      preconfig: false,
      note: "Machine properties like kernel-irqchip are now readable",
    },
    {
      num: 2,
      name: "PHASE_ACCEL_CREATED",
      short: "ACCEL_CREATED",
      site: "system/vl.c:3826",
      relPath: "system/vl.c",
      line: "3826",
      desc: "configure_accelerators() completes (tcg / hvf), and machine & accelerator compat/global properties are registered.",
      accel: "Ready (tcg/hvf)",
      infoCpus: false,
      preconfig: false,
      note: "QOM objects created earlier miss compat properties",
    },
    {
      num: 3,
      name: "PHASE_LATE_BACKENDS_CREATED",
      short: "LATE_BACKENDS",
      site: "system/vl.c:3856",
      relPath: "system/vl.c",
      line: "3856",
      desc: "Compat-aware backends and migration_object_init() are created. Passing --preconfig pauses QEMU right here.",
      accel: "Ready (tcg/hvf)",
      infoCpus: false,
      preconfig: true,
      note: "--preconfig pause point (send exit_preconfig to continue)",
    },
    {
      num: 4,
      name: "PHASE_MACHINE_INITIALIZED",
      short: "INITIALIZED",
      site: "hw/core/machine.c:1709",
      relPath: "hw/core/machine.c",
      line: "1709",
      desc: "qmp_x_exit_preconfig() runs machine_run_board_init(); CPUs, RAM, GICv3, PL011, and buses are instantiated.",
      accel: "Ready",
      infoCpus: true,
      preconfig: false,
      note: "Devices added here count as cold-plugged",
    },
    {
      num: 5,
      name: "PHASE_MACHINE_READY",
      short: "READY",
      site: "hw/core/machine.c:1757",
      relPath: "hw/core/machine.c",
      line: "1757",
      desc: "qdev_machine_creation_done() finishes; vCPUs may start. Passing -S holds RunState in paused (prelaunch).",
      accel: "Ready",
      infoCpus: true,
      preconfig: false,
      note: "Future devices are hot-plugged; preconfig restrictions lift",
    },
  ];

  function createPhaseStepper() {
    const wrap = document.createElement("div");
    wrap.className = "widget-card";
    let idx = 3;
    function draw() {
      const p = INIT_PHASES[idx];
      const link = resolveQemuLink(p.relPath, p.line, "blob");
      wrap.innerHTML = `
        <div class="widget-head">
          <div>
            <div class="widget-tag">Interactive State Machine · 2.2</div>
            <div class="widget-title">MachineInitPhase 6-Stage Stepper (see Labs 1.3 & 1.4)</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-sm" data-step="-1" ${idx === 0 ? "disabled" : ""}>← Prev</button>
            <button type="button" class="btn btn-sm btn-primary" data-step="1" ${idx === INIT_PHASES.length - 1 ? "disabled" : ""}>Next →</button>
          </div>
        </div>
        <div class="stepper-rail">
          ${INIT_PHASES.map(
            (s, i) => `
            <button type="button" class="step-node ${i === idx ? "active" : i < idx ? "done" : ""}" data-idx="${i}">
              <span class="step-idx">#${s.num}${s.preconfig ? " · ⏸" : ""}</span>
              <span class="step-short">${s.short}</span>
            </button>`
          ).join("")}
        </div>
        <div class="detail-panel">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;">
            <strong style="font-family:var(--font-mono);font-size:14.5px;color:var(--accent);">${p.name}</strong>
            <a class="src-chip" href="${escapeHtml(link.href)}" ${link.target ? `target="${link.target}" rel="noopener noreferrer"` : ""} title="${escapeHtml(link.title)}" style="text-decoration:none;"><span class="src-link">↗ ${escapeHtml(p.site)}</span></a>
          </div>
          <p style="margin:8px 0 0;font-size:13.5px;color:var(--text-muted);">${escapeHtml(p.desc)}</p>
          <div class="kv-row">
            <span class="kv-chip">accel: <strong>${escapeHtml(p.accel)}</strong></span>
            <span class="kv-chip ${p.infoCpus ? "ok" : "no"}">info cpus / qtree: ${p.infoCpus ? "Allowed ✓" : "Blocked ✕"}</span>
            <span class="kv-chip ${p.preconfig ? "warn" : ""}">${escapeHtml(p.note)}</span>
          </div>
        </div>`;
      wrap.querySelectorAll("[data-idx]").forEach((btn) => {
        btn.addEventListener("click", () => {
          idx = Number(btn.getAttribute("data-idx"));
          draw();
        });
      });
      wrap.querySelectorAll("[data-step]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const next = idx + Number(btn.getAttribute("data-step"));
          if (next >= 0 && next < INIT_PHASES.length) {
            idx = next;
            draw();
          }
        });
      });
    }
    draw();
    return wrap;
  }

  const BQL_STATES = [
    {
      label: "1. qemu_init()",
      owner: "Main Thread (thread #1)",
      order: "replay_mutex -> BQL (held)",
      summary: "qemu_init_subsystems() acquires the initial BQL so newly spawned vCPU threads cannot run before machine setup finishes.",
      tMain: { text: "Running qemu_init() · holds BQL", cls: "holds-lock" },
      tLoop: { text: "Not yet created", cls: "" },
      tVcpu: { text: "Waiting on init / BQL", cls: "" },
    },
    {
      label: "2. macOS Handoff",
      owner: "Transferring -> qemu_main",
      order: "bql_unlock() then replay_mutex_unlock()",
      summary: "CONFIG_DARWIN reserves the main thread for Cocoa/CFRunLoopRun(), so main() unlocks both mutexes and spawns qemu_main to re-acquire them.",
      tMain: { text: "Running CFRunLoopRun() (no lock)", cls: "" },
      tLoop: { text: "Re-acquires BQL -> qemu_main_loop()", cls: "holds-lock" },
      tVcpu: { text: "Ready (lock-free or paused by -S)", cls: "running-free" },
    },
    {
      label: "3. main_loop_wait() Sleep",
      owner: "FREE (unlocked)",
      order: "BQL dropped during qemu_poll_ns()",
      summary: "os_host_main_loop_wait() collects FDs and the soonest timer deadline, then releases the BQL while sleeping so other threads can make progress.",
      tMain: { text: "Running CFRunLoopRun() (no lock)", cls: "" },
      tLoop: { text: "Sleeping in qemu_poll_ns() · unlocked", cls: "" },
      tVcpu: { text: "Executing guest code lock-free (TCG/HVF)", cls: "running-free" },
    },
    {
      label: "4. PL011 MMIO Exit",
      owner: "vCPU #0 Thread",
      order: "vCPU briefly locks BQL -> callback -> unlock",
      summary: "Guest writes to 0x09000000 (PL011) and exits. The vCPU grabs the free BQL, updates FIFO/IRQ state safely, and immediately unlocks to resume guest execution.",
      tMain: { text: "Running CFRunLoopRun() (no lock)", cls: "" },
      tLoop: { text: "Polling (waits briefly if woken now)", cls: "" },
      tVcpu: { text: "Running MMIO callback · holds BQL", cls: "holds-lock" },
    },
  ];

  function createBqlVisualizer() {
    const wrap = document.createElement("div");
    wrap.className = "widget-card";
    let idx = 0;
    function draw() {
      const s = BQL_STATES[idx];
      wrap.innerHTML = `
        <div class="widget-head">
          <div>
            <div class="widget-tag">Concurrency Visualizer · 3.3</div>
            <div class="widget-title">macOS Threading & BQL (Big QEMU Lock) Ownership Flow</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-sm" data-bql-step="-1" ${idx === 0 ? "disabled" : ""}>← Prev</button>
            <button type="button" class="btn btn-sm btn-primary" data-bql-step="1" ${idx === BQL_STATES.length - 1 ? "disabled" : ""}>Next →</button>
          </div>
        </div>
        <div class="pill-bar">
          ${BQL_STATES.map((st, i) => `<button type="button" class="filter-pill ${i === idx ? "active" : ""}" data-bql="${i}">${st.label}</button>`).join("")}
        </div>
        <div class="bql-owner-banner">
          <span><strong>Current BQL Owner:</strong> <span style="font-family:var(--font-mono);color:var(--accent);font-weight:700;">${escapeHtml(s.owner)}</span></span>
          <span style="font-size:12px;color:var(--text-muted);">Order: <code>${escapeHtml(s.order)}</code></span>
        </div>
        <div class="bql-grid">
          <div class="thread-box ${s.tMain.cls}">
            <div class="thread-name">Main Thread (macOS UI)</div>
            <div class="thread-state">${escapeHtml(s.tMain.text)}</div>
          </div>
          <div class="thread-box ${s.tLoop.cls}">
            <div class="thread-name">qemu_main Thread (Event Loop)</div>
            <div class="thread-state">${escapeHtml(s.tLoop.text)}</div>
          </div>
          <div class="thread-box ${s.tVcpu.cls}">
            <div class="thread-name">vCPU #0 Thread</div>
            <div class="thread-state">${escapeHtml(s.tVcpu.text)}</div>
          </div>
        </div>
        <p style="margin:6px 0 0;font-size:13.5px;color:var(--text-muted);">${escapeHtml(s.summary)}</p>`;
      wrap.querySelectorAll("[data-bql]").forEach((btn) => {
        btn.addEventListener("click", () => {
          idx = Number(btn.getAttribute("data-bql"));
          draw();
        });
      });
      wrap.querySelectorAll("[data-bql-step]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const next = idx + Number(btn.getAttribute("data-bql-step"));
          if (next >= 0 && next < BQL_STATES.length) {
            idx = next;
            draw();
          }
        });
      });
    }
    draw();
    return wrap;
  }

  const PIXEL_LEVELS = [
    {
      id: "l1",
      label: "Level 1 · Protocol Twin (Recommended)",
      badge: "Feasibility: High (used in CI)",
      badgeCls: "ok",
      budTitle: "RootCanal Peripheral / Google Bumble",
      budDesc: "No second VM required. Host Python/C++ stack simulates BLE advertising, Fast Pair (GFPS), A2DP, HFP, and LE Audio (LC3).",
      budCls: "highlight",
      linkDesc: "Link Layer / TCP HCI",
      crosvmNote: "Phone runs cleanly on crosvm or QEMU; the earbud side needs no VM at all.",
      bottleneck: "Cannot execute real earbud MCU firmware binaries or test proprietary phone silicon features.",
    },
    {
      id: "l2",
      label: "Level 2 · MCU Firmware Emulation",
      badge: "Feasibility: Medium",
      badgeCls: "warn",
      budTitle: "QEMU TCG (qemu-system-arm) / Renode",
      budDesc: "Runs real RTOS/bare-metal firmware on a Cortex-M-class wireless MCU, bridging virtual UART/HCI into RootCanal.",
      budCls: "highlight",
      linkDesc: "HCI / UART Bridge",
      crosvmNote: "Never use crosvm for earbud firmware: no Linux, no KVM/EL2, no VirtIO, and crosvm has no TCG engine.",
      bottleneck: "Undocumented proprietary SoC peripherals (requires stubs / HALucination); slow TCG causes audio clock drift.",
    },
    {
      id: "l3",
      label: "Level 3 · DSP / RF / Acoustic Physics",
      badge: "Feasibility: Low (beyond VMMs)",
      badgeCls: "no",
      budTitle: "Vendor DSP Sim / SystemC / RTL / HIL",
      budDesc: "ANC algorithms on proprietary audio DSPs, us-level L/R clock sync, 2.4 GHz multipath fading, and acoustic feedback.",
      budCls: "warn-box",
      linkDesc: "Physical RF channel or HIL",
      crosvmNote: "Neither QEMU nor crosvm fits this tier; teams use vendor DSP simulators or Hardware-in-the-Loop (HIL).",
      bottleneck: "No physical acoustic/RF medium; proprietary DSP ISAs rarely have public emulator backends.",
    },
  ];

  function createPixelWidget() {
    const wrap = document.createElement("div");
    wrap.className = "widget-card";
    let activeIdx = 0;
    function draw() {
      const lv = PIXEL_LEVELS[activeIdx];
      wrap.innerHTML = `
        <div class="widget-head">
          <div>
            <div class="widget-tag">Interactive Architecture · Capstone</div>
            <div class="widget-title">Pixel Phone + Pixel Buds Fidelity Switcher</div>
          </div>
          <span class="kv-chip ${lv.badgeCls}">${escapeHtml(lv.badge)}</span>
        </div>
        <div class="pill-bar">
          ${PIXEL_LEVELS.map((p, i) => `<button type="button" class="filter-pill ${i === activeIdx ? "active" : ""}" data-px="${i}">${escapeHtml(p.label)}</button>`).join("")}
        </div>
        <div class="pipe-flow">
          <div class="pipe-node highlight">
            <div class="pipe-node-label">Left · Virtual Phone</div>
            <div class="pipe-node-title">Cuttlefish (crosvm / QEMU)</div>
            <div class="pipe-node-desc">Android Guest → Bluetooth Stack → <code>virtio-bt</code> driver running on same-arch KVM.</div>
          </div>
          <div class="pipe-arrow">⇄</div>
          <div class="pipe-node">
            <div class="pipe-node-label">Middle · Virtual Air</div>
            <div class="pipe-node-title">AOSP RootCanal</div>
            <div class="pipe-node-desc">Host virtual BT controller + Link Layer router connecting <code>virtio-bt</code> via <code>${escapeHtml(lv.linkDesc)}</code>.</div>
          </div>
          <div class="pipe-arrow">⇄</div>
          <div class="pipe-node ${lv.budCls}">
            <div class="pipe-node-label">Right · Virtual Earbuds</div>
            <div class="pipe-node-title">${escapeHtml(lv.budTitle)}</div>
            <div class="pipe-node-desc">${escapeHtml(lv.budDesc)}</div>
          </div>
        </div>
        <div class="detail-panel" style="font-size:13px;">
          <p style="margin:0 0 6px;"><strong>Why not "crosvm everywhere":</strong> ${escapeHtml(lv.crosvmNote)}</p>
          <p style="margin:0;color:var(--text-muted);"><strong>Primary bottleneck:</strong> ${escapeHtml(lv.bottleneck)}</p>
        </div>`;
      wrap.querySelectorAll("[data-px]").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeIdx = Number(btn.getAttribute("data-px"));
          draw();
        });
      });
    }
    draw();
    return wrap;
  }

  function createWidgetByName(name) {
    if (name === "eco") return createEcoWidget();
    if (name === "phase") return createPhaseStepper();
    if (name === "bql") return createBqlVisualizer();
    if (name === "pixel") return createPixelWidget();
    return null;
  }

  /* =========================================================
   * Mermaid Graceful Rendering (Online or Offline Fallback)
   * ======================================================= */
  let mermaidInitialized = false;
  function renderMermaidDiagrams(forceReinit) {
    const wraps = document.querySelectorAll(".mermaid-wrap");
    if (!wraps.length) return;
    if (typeof window.mermaid === "undefined") return;
    try {
      if (!mermaidInitialized || forceReinit) {
        window.mermaid.initialize({
          startOnLoad: false,
          theme: state.theme === "dark" ? "dark" : "default",
          securityLevel: "loose",
          flowchart: { useMaxWidth: true, htmlLabels: true },
        });
        mermaidInitialized = true;
      }
      wraps.forEach((wrap, i) => {
        const div = wrap.querySelector(".mermaid");
        const src = wrap.querySelector(".mermaid-source code");
        if (!div || !src) return;
        const code = src.textContent;
        const id = `mmd-svg-${Date.now()}-${i}`;
        window.mermaid
          .render(id, code)
          .then((res) => {
            div.innerHTML = res.svg;
            wrap.classList.add("rendered");
          })
          .catch(() => {
            /* keep readable fallback */
          });
      });
    } catch {
      /* offline / CDN error */
    }
  }

  /* =========================================================
   * Shared Subnav
   * ======================================================= */
  function renderSubnav(activeView, showModeSwitch) {
    const p = getProgressStats();
    const lecMode = state.lectureViewMode;
    return `
      <div class="subnav-bar">
        <div class="subnav-tabs">
          <a class="tab-pill ${activeView === "lecture-1" ? "active" : ""}" href="#lecture-1">📽 Lecture 1</a>
          <a class="tab-pill ${activeView === "lab-1" ? "active" : ""}" href="#lab-1">🧪 Lab 1 Workbench (${p.labDone}/${p.labTotal})</a>
          <a class="tab-pill ${activeView === "checkpoints-1" ? "active" : ""}" href="#checkpoints-1">✅ Checkpoints (${p.cpDone}/${p.cpTotal})</a>
          <a class="tab-pill ${activeView === "notes" ? "active" : ""}" href="#notes">📝 Study Notes</a>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          ${
            showModeSwitch
              ? `<div class="mode-switch" role="tablist" aria-label="Lecture view mode">
                  <button type="button" class="mode-btn ${lecMode === "slides" ? "active" : ""}" data-set-mode="slides">📽 Slides</button>
                  <button type="button" class="mode-btn ${lecMode === "notes" ? "active" : ""}" data-set-mode="notes">📄 Notes</button>
                </div>`
              : ""
          }
          <a class="btn btn-sm" href="#syllabus">← Syllabus</a>
        </div>
      </div>`;
  }

  function bindModeSwitch(container, tocPanel) {
    container.querySelectorAll("[data-set-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = btn.getAttribute("data-set-mode");
        if (nextMode === state.lectureViewMode) return;
        state.lectureViewMode = nextMode;
        if (nextMode !== "slides") {
          document.body.classList.remove("theater-mode");
        }
        saveState();
        updateSidebarProgress();
        renderLecture1(container, tocPanel);
      });
    });
  }

  /* =========================================================
   * Views
   * ======================================================= */

  function renderSyllabus(container, tocPanel) {
    tocPanel.style.display = "none";
    document.body.classList.remove("theater-mode");
    const p = getProgressStats();
    const lec = getLec1();
    const cap = DATA.capstone;
    const envHtml = DATA.environment
      .map(
        (e) => `
      <div class="env-item">
        <div class="env-label">${escapeHtml(e.label)}</div>
        <div class="env-value">${escapeHtml(e.value)}</div>
      </div>`
      )
      .join("");

    const syllabusHtml = DATA.syllabus
      .map((s) => {
        const isPub = s.status === "published";
        return `
        <div class="lec-card ${isPub ? "published" : "planned"}">
          <div class="lec-card-top">
            <span class="lec-num">LECTURE ${s.number}</span>
            <span class="status-badge ${isPub ? "pub" : "plan"}">${isPub ? "Published · Slides" : "Planned"}</span>
          </div>
          <h3>${escapeHtml(s.title)}</h3>
          <p>${escapeHtml(s.summary)}</p>
          <div class="anchor-tags">
            ${s.anchors.map((a) => `<span class="anchor-tag">${escapeHtml(a)}</span>`).join("")}
          </div>
          <div class="lec-card-actions">
            ${
              isPub
                ? `<a class="btn btn-sm btn-primary" href="#lecture-${s.number}">📽 Open Slides</a>
                   <a class="btn btn-sm" href="#lab-${s.number}">Lab ${s.number}</a>
                   <a class="btn btn-sm" href="#checkpoints-${s.number}">Self-Test</a>`
                : `<span style="font-size:12px;color:var(--text-subtle);">Ask in chat to generate after earlier lectures</span>`
            }
          </div>
        </div>`;
      })
      .join("");

    const capCardHtml = cap
      ? `
      <div class="section-heading">
        <h2>Capstone Case Study (Unlocked After Lec 1–7)</h2>
        <span>Prerequisites met: ${cap.prereqMetCount} / ${cap.prereqs.length} lectures</span>
      </div>
      <div class="capstone-card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
          <div>
            <div class="hero-eyebrow" style="color:var(--amber);margin-bottom:4px;">CAPSTONE · PREREQUISITE-GATED</div>
            <h3 style="margin:0 0 6px;font-size:18px;">${escapeHtml(cap.title)}</h3>
          </div>
          <span class="kv-chip warn">🔒 Recommended after Lec 1–7</span>
        </div>
        <p style="margin:0 0 8px;font-size:13.5px;color:var(--text-muted);">Combines Cuttlefish (<code>crosvm</code> / QEMU) + <code>virtio-bt</code> + <code>RootCanal</code> + <code>Bumble</code> + QEMU TCG Cortex-M / Renode, tying together QOM, MMIO, TCG, HVF/KVM, and VirtIO.</p>
        <div class="prereq-pills">
          ${cap.prereqs
            .map((n) => {
              const met = DATA.lectures.some((l) => l.number === n);
              return `<span class="prereq-pill ${met ? "met" : ""}">${met ? "✓" : "○"} Lec ${n}</span>`;
            })
            .join("")}
        </div>
        <a class="btn btn-sm" href="#capstone">View Prerequisites Map →</a>
      </div>`
      : "";

    const refsHtml = DATA.references
      .map(
        (r) => `
      <div class="ref-card">
        <div class="ref-kind">${escapeHtml(r.kind)}</div>
        <h4>${escapeHtml(r.name)}</h4>
        <p>${escapeHtml(r.desc)}</p>
        ${
          r.links && r.links.length
            ? `<div class="ref-links">${r.links
                .map((l) => `<a class="btn btn-sm" href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer">↗ ${escapeHtml(l.label)}</a>`)
                .join("")}</div>`
            : ""
        }
      </div>`
      )
      .join("");

    container.innerHTML = `
      <section class="hero-card">
        <div class="hero-eyebrow">${escapeHtml(DATA.courseCode)} · Slides-First Study Portal · Built ${escapeHtml(DATA.generatedAt)}</div>
        <h1>${escapeHtml(DATA.courseTitle)}</h1>
        <p class="hero-desc">${escapeHtml(DATA.subtitle)}. Lectures default to <strong>Slides mode</strong> (keyboard navigation, speaker notes, embedded widgets) with a 1-click switch to full Notes. Works offline over <code>file://</code>; progress saves locally.</p>
        <div class="hero-actions">
          <a class="btn btn-primary" href="#lecture-1">📽 Start Lecture 1 Slides →</a>
          <a class="btn btn-teal" href="#lab-1">Open Lab 1 Workbench</a>
          <a class="btn" href="#checkpoints-1">Checkpoints (Q1–Q${lec ? lec.checkpoints.length : 6})</a>
        </div>
        <div class="progress-track" style="height:10px;">
          <div class="progress-fill" style="width:${p.pct}%;"></div>
        </div>
        <div class="stat-row">
          <div class="stat-box">
            <div class="stat-val">${p.pct}%</div>
            <div class="stat-lbl">Lecture 1 Progress (${p.done}/${p.total})</div>
          </div>
          <div class="stat-box">
            <div class="stat-val">${lec && lec.slides ? lec.slides.length : 0}</div>
            <div class="stat-lbl">Lecture 1 Slides</div>
          </div>
          <div class="stat-box">
            <div class="stat-val">${p.labDone} / ${p.labTotal}</div>
            <div class="stat-lbl">Hands-on Labs Done</div>
          </div>
          <div class="stat-box">
            <div class="stat-val">${p.cpDone} / ${p.cpTotal}</div>
            <div class="stat-lbl">Checkpoints Mastered</div>
          </div>
        </div>
      </section>

      <div class="section-heading">
        <h2>Local Lab Environment (Verified)</h2>
        <span>Apple Silicon · Ready to run Lab 1 without rebuilding</span>
      </div>
      <div class="env-grid">${envHtml}</div>

      <div class="section-heading">
        <h2>8-Lecture Course Schedule</h2>
        <span>One lecture at a time · Lecture 1 defaults to Slides mode</span>
      </div>
      <div class="syllabus-grid">${syllabusHtml}</div>

      ${capCardHtml}

      <div class="section-heading">
        <h2>Reference University Courses & Papers</h2>
        <span>Foundations + systems engineering</span>
      </div>
      <div class="ref-grid">${refsHtml}</div>
    `;
  }

  let tocObserver = null;
  function setupTocSpy(tocPanel, tocItems) {
    if (tocObserver) {
      tocObserver.disconnect();
      tocObserver = null;
    }
    if (!tocItems || !tocItems.length) {
      tocPanel.style.display = "none";
      return;
    }
    tocPanel.style.display = "";
    tocPanel.innerHTML = `
      <div class="toc-title">On This Page</div>
      <ul class="toc-list">
        ${tocItems
          .map(
            (t) =>
              `<li><a class="toc-link lvl-${t.level}" href="#${t.id}" data-toc-id="${t.id}">${escapeHtml(t.text)}</a></li>`
          )
          .join("")}
      </ul>`;

    tocPanel.querySelectorAll(".toc-link").forEach((a) => {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const target = document.getElementById(a.getAttribute("data-toc-id"));
        if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });

    const headings = tocItems.map((t) => document.getElementById(t.id)).filter(Boolean);
    if (!headings.length || typeof IntersectionObserver === "undefined") return;

    tocObserver = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((en) => en.isIntersecting);
        if (!visible.length) return;
        const topId = visible[0].target.id;
        tocPanel.querySelectorAll(".toc-link").forEach((el) => {
          el.classList.toggle("active", el.getAttribute("data-toc-id") === topId);
        });
      },
      { rootMargin: "-10% 0px -75% 0px", threshold: 0 }
    );
    headings.forEach((h) => tocObserver.observe(h));
  }

  function injectNotesWidgets(articleEl) {
    const headings = Array.from(articleEl.querySelectorAll("h2, h3"));
    const findHeading = (substr) =>
      headings.find((h) => (h.getAttribute("data-heading-raw") || h.textContent).includes(substr));

    const h14 = findHeading("1.4");
    if (h14) h14.insertAdjacentElement("afterend", createEcoWidget());
    const h22 = findHeading("2.2");
    if (h22) h22.insertAdjacentElement("afterend", createPhaseStepper());
    const h33 = findHeading("3.3");
    if (h33) h33.insertAdjacentElement("afterend", createBqlVisualizer());
  }

  /* =========================================================
   * Slide Deck Mode (Default for Lecture 1)
   * ======================================================= */
  let overviewModalOpen = false;

  function closeOverviewModal() {
    overviewModalOpen = false;
    const existing = document.getElementById("overview-backdrop");
    if (existing) existing.remove();
  }

  function openOverviewModal(slides, currentIdx, onPick) {
    closeOverviewModal();
    overviewModalOpen = true;
    const bd = document.createElement("div");
    bd.id = "overview-backdrop";
    bd.className = "overview-backdrop";
    bd.innerHTML = `
      <div class="overview-modal" role="dialog" aria-modal="true" aria-label="Slide Overview">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
          <div>
            <div class="widget-tag">SLIDE OVERVIEW</div>
            <h3 style="margin:2px 0 0;font-size:18px;">Lecture 1 — All ${slides.length} Slides</h3>
          </div>
          <button type="button" class="btn btn-sm" id="ov-close-btn">Close (Esc)</button>
        </div>
        <div class="overview-grid">
          ${slides
            .map(
              (s, i) => `
            <button type="button" class="ov-card ${i === currentIdx ? "active" : ""}" data-ov-idx="${i}">
              <span class="ov-num">SLIDE ${String(s.index).padStart(2, "0")}${s.widget ? " · Interactive" : ""}</span>
              <span class="ov-sec">${escapeHtml(s.section)}</span>
              <span class="ov-title">${escapeHtml(s.title)}</span>
            </button>`
            )
            .join("")}
        </div>
      </div>`;
    document.body.appendChild(bd);
    bd.addEventListener("click", (e) => {
      if (e.target === bd) closeOverviewModal();
    });
    bd.querySelector("#ov-close-btn").addEventListener("click", closeOverviewModal);
    bd.querySelectorAll("[data-ov-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-ov-idx"));
        closeOverviewModal();
        onPick(idx);
      });
    });
  }

  function renderLecture1Slides(container, tocPanel, lec) {
    tocPanel.style.display = "none";
    const slides = lec.slides || [];
    if (!slides.length) {
      renderLecture1Notes(container, tocPanel, lec);
      return;
    }

    if (state.slideIndex < 0 || state.slideIndex >= slides.length) {
      state.slideIndex = 0;
    }
    const idx = state.slideIndex;
    const s = slides[idx];
    const pct = Math.round(((idx + 1) / slides.length) * 100);
    const isTheater = document.body.classList.contains("theater-mode");

    container.innerHTML = `
      ${renderSubnav("lecture-1", true)}
      <div class="deck-shell">
        <div class="deck-topbar">
          <div class="deck-meta">
            <span class="deck-counter">SLIDE ${String(idx + 1).padStart(2, "0")} / ${String(slides.length).padStart(2, "0")}</span>
            <span class="deck-section-label">${escapeHtml(s.section)}</span>
          </div>
          <div class="deck-tools">
            <button type="button" class="btn btn-sm" id="deck-overview-btn">▦ Overview (G)</button>
            <button type="button" class="btn btn-sm ${state.showSpeakerNotes ? "btn-primary" : ""}" id="deck-notes-btn">📝 Notes (N)</button>
            <button type="button" class="btn btn-sm ${isTheater ? "btn-primary" : ""}" id="deck-theater-btn">${isTheater ? "⤫ Exit Focus (F)" : "⛶ Focus (F)"}</button>
          </div>
        </div>

        <div class="progress-track" style="height:5px;">
          <div class="progress-fill" style="width:${pct}%;"></div>
        </div>

        <section class="slide-stage ${idx === 0 ? "is-cover" : ""}">
          <div class="article-body" id="slide-body">${s.bodyHtml}</div>
          <div id="slide-widget-slot"></div>
        </section>

        ${
          s.notesHtml && state.showSpeakerNotes
            ? `<section class="speaker-notes">
                <div class="speaker-notes-head">
                  <span>Speaker Notes</span>
                  <button type="button" class="btn btn-sm" id="deck-notes-close">Hide</button>
                </div>
                <div class="article-body">${s.notesHtml}</div>
              </section>`
            : ""
        }

        <div class="deck-controls">
          <button type="button" class="btn" id="slide-prev-btn" ${idx === 0 ? "disabled" : ""}>← Prev</button>
          <div class="deck-center">
            <div class="deck-dots">
              ${slides
                .map(
                  (sl, i) =>
                    `<button type="button" class="deck-dot ${i === idx ? "active" : ""}" data-dot="${i}" title="Slide ${i + 1}: ${escapeHtml(sl.title)}" aria-label="Jump to slide ${i + 1}"></button>`
                )
                .join("")}
            </div>
            <div class="deck-shortcuts">Keys: <code>←</code> / <code>→</code> / <code>Space</code> navigate · <code>G</code> overview · <code>N</code> notes · <code>F</code> focus</div>
          </div>
          <button type="button" class="btn btn-primary" id="slide-next-btn" ${idx === slides.length - 1 ? "disabled" : ""}>Next →</button>
        </div>
      </div>`;

    bindModeSwitch(container, tocPanel);

    if (s.widget) {
      const wSlot = document.getElementById("slide-widget-slot");
      const widgetEl = createWidgetByName(s.widget);
      if (wSlot && widgetEl) wSlot.appendChild(widgetEl);
    }

    const goTo = (nextIdx) => {
      const clamped = Math.max(0, Math.min(slides.length - 1, nextIdx));
      if (clamped === state.slideIndex) return;
      state.slideIndex = clamped;
      saveState();
      renderLecture1Slides(container, tocPanel, lec);
      window.scrollTo({ top: 0, behavior: "smooth" });
    };

    document.getElementById("slide-prev-btn").addEventListener("click", () => goTo(idx - 1));
    document.getElementById("slide-next-btn").addEventListener("click", () => goTo(idx + 1));
    container.querySelectorAll("[data-dot]").forEach((dot) => {
      dot.addEventListener("click", () => goTo(Number(dot.getAttribute("data-dot"))));
    });
    document.getElementById("deck-overview-btn").addEventListener("click", () => openOverviewModal(slides, idx, goTo));
    document.getElementById("deck-notes-btn").addEventListener("click", () => {
      state.showSpeakerNotes = !state.showSpeakerNotes;
      saveState();
      renderLecture1Slides(container, tocPanel, lec);
    });
    const closeNotesBtn = document.getElementById("deck-notes-close");
    if (closeNotesBtn) {
      closeNotesBtn.addEventListener("click", () => {
        state.showSpeakerNotes = false;
        saveState();
        renderLecture1Slides(container, tocPanel, lec);
      });
    }
    document.getElementById("deck-theater-btn").addEventListener("click", () => {
      document.body.classList.toggle("theater-mode");
      renderLecture1Slides(container, tocPanel, lec);
    });

    hydrateSourceChips(container);
    renderMermaidDiagrams(false);
  }

  function renderLecture1Notes(container, tocPanel, lec) {
    document.body.classList.remove("theater-mode");
    container.innerHTML = `
      ${renderSubnav("lecture-1", true)}
      <article class="article-card">
        <div class="article-body" id="lecture-article-body">${lec.html}</div>
      </article>
      <div style="display:flex;justify-content:space-between;margin-top:18px;gap:10px;flex-wrap:wrap;">
        <a class="btn" href="#syllabus">← Back to Syllabus</a>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <a class="btn btn-teal" href="#lab-1">Go to Lab 1 Workbench →</a>
          <a class="btn btn-primary" href="#checkpoints-1">Self-Test Q1–Q${lec.checkpoints.length} →</a>
        </div>
      </div>`;

    bindModeSwitch(container, tocPanel);
    const bodyEl = document.getElementById("lecture-article-body");
    injectNotesWidgets(bodyEl);
    setupTocSpy(tocPanel, lec.toc);
    hydrateSourceChips(container);
    renderMermaidDiagrams(false);
  }

  function renderLecture1(container, tocPanel) {
    const lec = getLec1();
    if (!lec) {
      container.innerHTML = "<p>Lecture 1 data not found. Please run <code>python3 build_site.py</code>.</p>";
      return;
    }
    if (state.lectureViewMode === "slides" && lec.slides && lec.slides.length) {
      renderLecture1Slides(container, tocPanel, lec);
    } else {
      renderLecture1Notes(container, tocPanel, lec);
    }
  }

  function renderLab1(container, tocPanel) {
    tocPanel.style.display = "none";
    document.body.classList.remove("theater-mode");
    const lec = getLec1();
    if (!lec) return;
    const p = getProgressStats();

    const labCardsHtml = lec.labs.items
      .map((lab) => {
        const done = !!state.labs[lab.id];
        return `
        <div class="lab-card ${done ? "completed" : ""}" id="card-${lab.id}">
          <div class="check-header">
            <label class="check-label">
              <input type="checkbox" data-lab-toggle="${lab.id}" ${done ? "checked" : ""}>
              <span>${escapeHtml(lab.title)}</span>
            </label>
            <span class="status-badge ${done ? "pub" : "plan"}">${done ? "Done" : "Pending"}</span>
          </div>
          <div class="article-body" style="font-size:14px;">${lab.html}</div>
        </div>`;
      })
      .join("");

    const readRowsHtml = lec.readingItems
      .map((r) => {
        const done = !!state.readings[r.id];
        const link = resolveQemuLink(r.relPath, r.lineStart, r.kind);
        return `
        <div class="reading-row ${done ? "checked" : ""}">
          <div class="reading-main">
            <input type="checkbox" data-read-toggle="${r.id}" ${done ? "checked" : ""}>
            <div style="min-width:0;">
              <div style="font-family:var(--font-mono);font-size:13px;font-weight:700;color:var(--accent);word-break:break-all;">
                ${escapeHtml(r.relPath)}${r.lines ? ` <span style="color:var(--text-subtle);font-weight:500;">(${escapeHtml(r.lines)})</span>` : ""}
              </div>
              <div class="reading-desc">${r.descHtml}</div>
            </div>
          </div>
          <div class="reading-actions">
            <a class="btn btn-sm" href="${escapeHtml(link.href)}" ${link.target ? `target="${link.target}" rel="noopener noreferrer"` : ""} title="${escapeHtml(link.title)}">↗ ${escapeHtml(link.label)}</a>
            <button type="button" class="btn btn-sm" data-copy-text="${escapeHtml(link.copyText)}">Copy Path</button>
          </div>
        </div>`;
      })
      .join("");

    container.innerHTML = `
      ${renderSubnav("lab-1", false)}
      <section class="hero-card" style="padding:22px 24px;">
        <div class="hero-eyebrow">LAB WORKBENCH · LECTURE 1</div>
        <h1 style="font-size:23px;">Hands-on Lab 1: Inspecting Live QEMU on Apple Silicon</h1>
        <p class="hero-desc" style="margin-bottom:12px;">Check off each lab and source-reading item as you complete it. Progress saves locally; every command supports one-click copy.</p>
        <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:13px;font-weight:600;color:var(--text-muted);">
          <span>Labs: <strong style="color:var(--teal);">${p.labDone}/${p.labTotal}</strong></span>
          <span>Source reading: <strong style="color:var(--accent);">${p.readDone}/${p.readTotal}</strong></span>
        </div>
      </section>

      <div class="alert-warn">
        <strong>Common Pitfall:</strong> Do <strong>not</strong> pass <code>-nographic</code> and <code>-monitor stdio</code> together, or QEMU exits with <code>cannot use stdio by multiple character devices</code>. All labs use <code>-display none -serial none -monitor stdio</code>.
      </div>

      ${labCardsHtml}

      <div class="section-heading">
        <h2>Required Reading Checklist</h2>
        <span>${getActiveLocalQemuRepo() ? "Links jump straight to VS Code" : "Links open upstream QEMU GitLab (set ⚙ Path for VS Code)"}</span>
      </div>
      <div class="reading-list">${readRowsHtml}</div>

      ${
        lec.theoryRefsHtml
          ? `<div class="article-card" style="margin-top:20px;padding:18px 22px;"><h3 style="margin-top:0;">Theory & Official References</h3><div class="article-body">${lec.theoryRefsHtml}</div></div>`
          : ""
      }`;

    container.querySelectorAll("[data-lab-toggle]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const id = cb.getAttribute("data-lab-toggle");
        state.labs[id] = cb.checked;
        saveState();
        updateSidebarProgress();
        renderLab1(container, tocPanel);
      });
    });

    container.querySelectorAll("[data-read-toggle]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const id = cb.getAttribute("data-read-toggle");
        state.readings[id] = cb.checked;
        saveState();
        updateSidebarProgress();
        renderLab1(container, tocPanel);
      });
    });
  }

  function renderCheckpoints1(container, tocPanel) {
    tocPanel.style.display = "none";
    document.body.classList.remove("theater-mode");
    const lec = getLec1();
    if (!lec) return;
    const p = getProgressStats();

    const cards = lec.checkpoints
      .map((cp) => {
        const mastered = !!state.checkpoints[cp.id];
        return `
        <div class="cp-card ${mastered ? "mastered" : ""}" id="cp-${cp.id}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
            <div style="font-size:15.5px;font-weight:700;line-height:1.45;">
              <span class="cp-code">${escapeHtml(cp.code)}</span>${escapeHtml(cp.shortTitle)}
            </div>
            <span class="status-badge ${mastered ? "pub" : "plan"}">${mastered ? "Mastered" : "Review"}</span>
          </div>
          ${cp.promptHtml ? `<div class="article-body" style="margin-top:8px;font-size:14px;">${cp.promptHtml}</div>` : ""}
          <div class="cp-actions">
            <button type="button" class="btn btn-sm" data-reveal-cp="${cp.id}">Show Answer</button>
            <button type="button" class="btn btn-sm ${mastered ? "" : "btn-teal"}" data-master-cp="${cp.id}">
              ${mastered ? "Unmark Mastered" : "✓ Mark Mastered"}
            </button>
          </div>
          <div class="cp-answer article-body" id="ans-${cp.id}">${cp.answerHtml}</div>
        </div>`;
      })
      .join("");

    container.innerHTML = `
      ${renderSubnav("checkpoints-1", false)}
      <section class="hero-card" style="padding:22px 24px;">
        <div class="hero-eyebrow">RECITATION / SELF-TEST · LECTURE 1</div>
        <h1 style="font-size:23px;">Checkpoints Self-Test (Q1–Q${lec.checkpoints.length})</h1>
        <p class="hero-desc" style="margin-bottom:10px;">Reason through each question first, then reveal the reference answer. Mastered: <strong>${p.cpDone} / ${p.cpTotal}</strong>.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" id="cp-expand-all">Expand All Answers</button>
          <button type="button" class="btn btn-sm" id="cp-collapse-all">Collapse All</button>
        </div>
      </section>
      ${cards}`;

    container.querySelectorAll("[data-reveal-cp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-reveal-cp");
        const box = document.getElementById(`ans-${id}`);
        if (!box) return;
        const open = box.classList.toggle("open");
        btn.textContent = open ? "Hide Answer" : "Show Answer";
      });
    });

    container.querySelectorAll("[data-master-cp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-master-cp");
        state.checkpoints[id] = !state.checkpoints[id];
        saveState();
        updateSidebarProgress();
        renderCheckpoints1(container, tocPanel);
      });
    });

    document.getElementById("cp-expand-all").addEventListener("click", () => {
      container.querySelectorAll(".cp-answer").forEach((el) => el.classList.add("open"));
      container.querySelectorAll("[data-reveal-cp]").forEach((btn) => (btn.textContent = "Hide Answer"));
    });
    document.getElementById("cp-collapse-all").addEventListener("click", () => {
      container.querySelectorAll(".cp-answer").forEach((el) => el.classList.remove("open"));
      container.querySelectorAll("[data-reveal-cp]").forEach((btn) => (btn.textContent = "Show Answer"));
    });
  }

  function renderCapstone(container, tocPanel) {
    tocPanel.style.display = "none";
    document.body.classList.remove("theater-mode");
    const cap = DATA.capstone;
    if (!cap) {
      container.innerHTML = "<p>Capstone data not found.</p>";
      return;
    }

    const allMet = cap.prereqMetCount >= cap.prereqs.length;
    const unlocked = allMet || state.capstonePreviewUnlocked;

    const prereqPills = cap.prereqs
      .map((n) => {
        const met = DATA.lectures.some((l) => l.number === n);
        return `<span class="prereq-pill ${met ? "met" : ""}">${met ? "✓" : "○"} Lecture ${n}</span>`;
      })
      .join("");

    container.innerHTML = `
      <div class="subnav-bar">
        <div class="hero-eyebrow" style="margin:0;color:var(--amber);">CAPSTONE CASE STUDY · PREREQUISITES: LECTURES 1–7</div>
        <a class="btn btn-sm" href="#syllabus">← Back to Syllabus</a>
      </div>

      <section class="capstone-card" style="margin-bottom:18px;">
        <h1 style="margin:0 0 8px;font-size:24px;">${escapeHtml(cap.title)}</h1>
        <p style="margin:0 0 6px;font-size:14px;color:var(--text-muted);">
          Requires <strong>QOM & board modeling (Lec 2)</strong>, <strong>MMIO emulation (Lec 3)</strong>, <strong>TCG cross-arch & clock drift (Lec 4–5)</strong>, <strong>HVF/KVM (Lec 6)</strong>, and <strong>VirtIO (<code>virtio-bt</code>) (Lec 7)</strong>.
        </p>
        <div class="prereq-pills">${prereqPills}</div>
        <div style="font-size:13px;font-weight:600;color:var(--text-muted);">
          Prerequisites met: <strong>${cap.prereqMetCount} / ${cap.prereqs.length}</strong>
          ${allMet ? "(All prerequisites satisfied!)" : "(Recommended after completing Lectures 1–7)"}
        </div>
      </section>

      ${
        !unlocked
          ? `<div class="gate-lock-panel">
              <div style="font-size:32px;margin-bottom:8px;">🔒</div>
              <h3 style="margin:0 0 6px;">Prerequisites Not Yet Complete (${cap.prereqMetCount} / ${cap.prereqs.length})</h3>
              <p style="margin:0 0 16px;font-size:13.5px;color:var(--text-muted);max-width:540px;margin-left:auto;margin-right:auto;">
                This case study stays collapsed by default until Lectures 1–7 are done so every concept clicks cleanly. You can also preview the blueprint early below.
              </p>
              <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
                <a class="btn btn-primary" href="#lecture-1">Continue Lecture 1 Slides</a>
                <button type="button" class="btn" id="unlock-capstone-btn">Preview Capstone Early</button>
              </div>
            </div>`
          : `<article class="article-card">
              ${
                !allMet
                  ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:14px;padding:10px 14px;border-radius:8px;background:var(--amber-soft);border:1px solid var(--amber-border);font-size:13px;">
                      <span>Viewing in <strong>Early Preview Mode</strong> (prerequisites met: ${cap.prereqMetCount}/${cap.prereqs.length}).</span>
                      <button type="button" class="btn btn-sm" id="relock-capstone-btn">Collapse Again</button>
                    </div>`
                  : ""
              }
              <div id="cs-widget-slot"></div>
              <div class="article-body">${cap.html}</div>
            </article>`
      }`;

    const unlockBtn = document.getElementById("unlock-capstone-btn");
    if (unlockBtn) {
      unlockBtn.addEventListener("click", () => {
        state.capstonePreviewUnlocked = true;
        saveState();
        renderCapstone(container, tocPanel);
      });
    }
    const relockBtn = document.getElementById("relock-capstone-btn");
    if (relockBtn) {
      relockBtn.addEventListener("click", () => {
        state.capstonePreviewUnlocked = false;
        saveState();
        renderCapstone(container, tocPanel);
      });
    }
    if (unlocked) {
      const slot = document.getElementById("cs-widget-slot");
      if (slot) slot.appendChild(createPixelWidget());
      renderMermaidDiagrams(false);
    }
  }

  function renderNotes(container, tocPanel) {
    tocPanel.style.display = "none";
    document.body.classList.remove("theater-mode");
    const noteKey = "lecture-1";
    const currentText = state.notes[noteKey] || "";
    container.innerHTML = `
      ${renderSubnav("notes", false)}
      <article class="article-card">
        <div class="hero-eyebrow">LOCAL SCRATCHPAD</div>
        <h1 style="margin:0 0 8px;font-size:24px;">Lecture 1 Study Notes</h1>
        <p style="margin:0 0 14px;font-size:13.5px;color:var(--text-muted);">Notes auto-save to browser <code>localStorage</code> (key <code>${STORAGE_KEY}</code>) and can be exported as Markdown anytime.</p>
        <textarea class="notes-textarea" id="notes-editor" placeholder="Jot down source walkthrough notes, lldb output snippets, or follow-up questions...">${escapeHtml(currentText)}</textarea>
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-top:12px;">
          <span id="notes-status" style="font-size:12.5px;color:var(--text-subtle);">Ready (auto-saves while typing)</span>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-primary" id="export-notes-btn">Export Markdown</button>
            <button type="button" class="btn btn-sm" id="reset-progress-btn">Reset All Progress</button>
          </div>
        </div>
      </article>`;

    const ta = document.getElementById("notes-editor");
    const status = document.getElementById("notes-status");
    let timer = null;
    ta.addEventListener("input", () => {
      status.textContent = "Saving...";
      clearTimeout(timer);
      timer = setTimeout(() => {
        state.notes[noteKey] = ta.value;
        saveState();
        status.textContent = `Saved (${ta.value.length} chars)`;
      }, 220);
    });

    document.getElementById("export-notes-btn").addEventListener("click", () => {
      const p = getProgressStats();
      const md =
        `# CS 290Q — Lecture 1 Study Notes\n\n` +
        `- Overall progress: ${p.done}/${p.total} (${p.pct}%)\n` +
        `- Labs done: ${p.labDone}/${p.labTotal}\n` +
        `- Source readings: ${p.readDone}/${p.readTotal}\n` +
        `- Checkpoints mastered: ${p.cpDone}/${p.cpTotal}\n\n` +
        `---\n\n${ta.value || "(No notes yet)"}\n`;
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "cs290q-lecture-01-notes.md";
      a.click();
      URL.revokeObjectURL(url);
      showToast("Exported cs290q-lecture-01-notes.md");
    });

    document.getElementById("reset-progress-btn").addEventListener("click", () => {
      if (!confirm("Clear all lab, reading, checkpoint progress and study notes? This cannot be undone.")) return;
      const keepTheme = state.theme;
      state = structuredClone(DEFAULT_STATE);
      state.theme = keepTheme;
      saveState();
      updateSidebarProgress();
      showToast("All progress reset");
      renderNotes(container, tocPanel);
    });
  }

  /* =========================================================
   * Search
   * ======================================================= */
  function renderSearchPanel(query, container) {
    const q = query.trim().toLowerCase();
    if (!q) return;
    const lec = getLec1();
    if (!lec) return;
    const hits = [];
    (lec.slides || []).forEach((s, i) => {
      if (`${s.section} ${s.title}`.toLowerCase().includes(q)) {
        hits.push({ kind: `Slide ${i + 1}`, label: s.title, href: "#lecture-1", slideIdx: i });
      }
    });
    lec.toc.forEach((t) => {
      if (t.text.toLowerCase().includes(q)) {
        hits.push({ kind: "Notes", label: t.text, href: "#lecture-1", scrollId: t.id });
      }
    });
    lec.readingItems.forEach((r) => {
      if (`${r.relPath} ${r.descHtml}`.toLowerCase().includes(q)) {
        hits.push({ kind: "Reading", label: `${r.relPath} ${r.lines}`, href: "#lab-1" });
      }
    });
    lec.labs.items.forEach((l) => {
      if (`${l.title} ${l.html}`.toLowerCase().includes(q)) {
        hits.push({ kind: "Lab", label: l.title, href: "#lab-1" });
      }
    });
    lec.checkpoints.forEach((cp) => {
      if (`${cp.code} ${cp.shortTitle} ${cp.promptHtml}`.toLowerCase().includes(q)) {
        hits.push({ kind: "Checkpoint", label: `${cp.code}: ${cp.shortTitle}`, href: "#checkpoints-1" });
      }
    });
    if (DATA.capstone && `${DATA.capstone.title} ${DATA.capstone.html}`.toLowerCase().includes(q)) {
      hits.push({ kind: "Capstone", label: DATA.capstone.title, href: "#capstone" });
    }

    const box = document.createElement("div");
    box.className = "search-results";
    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong>${hits.length} result${hits.length === 1 ? "" : "s"} for "${escapeHtml(query)}"</strong>
        <button type="button" class="btn btn-sm" id="clear-search-btn">Clear</button>
      </div>
      ${
        hits.length
          ? hits
              .slice(0, 14)
              .map((h) => {
                const extra = h.slideIdx !== undefined
                  ? `data-jump-slide="${h.slideIdx}"`
                  : h.scrollId
                  ? `data-scroll-id="${h.scrollId}"`
                  : "";
                return `<a class="search-hit" href="${h.href}" ${extra}><span class="search-hit-kind">${escapeHtml(h.kind)}</span>${escapeHtml(h.label)}</a>`;
              })
              .join("")
          : `<p style="margin:8px 0 0;font-size:13px;color:var(--text-subtle);">No matches. Try: BQL, crosvm, preconfig, hvf_vm_map, RootCanal</p>`
      }`;
    container.prepend(box);
    box.querySelector("#clear-search-btn").addEventListener("click", () => {
      const inp = document.getElementById("sidebar-search-input");
      if (inp) inp.value = "";
      box.remove();
    });
    box.querySelectorAll("[data-jump-slide]").forEach((a) => {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        state.lectureViewMode = "slides";
        state.slideIndex = Number(a.getAttribute("data-jump-slide"));
        saveState();
        const inp = document.getElementById("sidebar-search-input");
        if (inp) inp.value = "";
        location.hash = "#lecture-1";
        renderCurrentRoute();
      });
    });
    box.querySelectorAll("[data-scroll-id]").forEach((a) => {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const sid = a.getAttribute("data-scroll-id");
        state.lectureViewMode = "notes";
        saveState();
        location.hash = "#lecture-1";
        renderCurrentRoute();
        setTimeout(() => {
          const el = document.getElementById(sid);
          if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 80);
      });
    });
  }

  /* =========================================================
   * Router & Global Events
   * ======================================================= */
  const KNOWN_VIEWS = new Set(["syllabus", "lecture-1", "lab-1", "checkpoints-1", "capstone", "notes"]);

  function getActiveRoute() {
    const h = (location.hash || "#syllabus").replace(/^#/, "");
    return KNOWN_VIEWS.has(h) ? h : "syllabus";
  }

  function renderCurrentRoute() {
    closeOverviewModal();
    const route = getActiveRoute();
    const container = document.getElementById("page-main");
    const tocPanel = document.getElementById("toc-panel");
    const searchInp = document.getElementById("sidebar-search-input");

    document.querySelectorAll(".sidebar .nav-item[data-route]").forEach((el) => {
      el.classList.toggle("active", el.getAttribute("data-route") === route);
    });

    if (route === "syllabus") renderSyllabus(container, tocPanel);
    else if (route === "lecture-1") renderLecture1(container, tocPanel);
    else if (route === "lab-1") renderLab1(container, tocPanel);
    else if (route === "checkpoints-1") renderCheckpoints1(container, tocPanel);
    else if (route === "capstone") renderCapstone(container, tocPanel);
    else if (route === "notes") renderNotes(container, tocPanel);

    if (searchInp && searchInp.value.trim()) {
      renderSearchPanel(searchInp.value, container);
    }

    hydrateSourceChips(container);
    updateSidebarProgress();
    window.scrollTo({ top: 0, behavior: "auto" });

    document.querySelector(".sidebar").classList.remove("open");
    document.querySelector(".sidebar-backdrop").classList.remove("open");
  }

  function initSidebarPlannedLectures() {
    const list = document.getElementById("planned-lectures-nav");
    if (!list || !DATA) return;
    list.innerHTML = DATA.syllabus
      .filter((s) => s.status !== "published")
      .map(
        (s) => `
      <a class="nav-item locked" href="#syllabus" title="Planned: ${escapeHtml(s.title)}">
        <span class="nav-item-left">
          <span class="nav-item-text">Lec ${s.number}: ${escapeHtml(s.title)}</span>
        </span>
        <span class="nav-pill">Soon</span>
      </a>`
      )
      .join("");
  }

  function handleSlideKeydown(e) {
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (document.activeElement && document.activeElement.isContentEditable)) {
      return;
    }

    if (e.key === "Escape") {
      if (overviewModalOpen) {
        closeOverviewModal();
        return;
      }
      if (document.body.classList.contains("theater-mode")) {
        document.body.classList.remove("theater-mode");
        renderCurrentRoute();
        return;
      }
    }

    if (getActiveRoute() !== "lecture-1" || state.lectureViewMode !== "slides") return;
    const lec = getLec1();
    if (!lec || !lec.slides || !lec.slides.length) return;
    const container = document.getElementById("page-main");
    const tocPanel = document.getElementById("toc-panel");

    if (e.key === "ArrowRight" || e.key === " ") {
      e.preventDefault();
      if (state.slideIndex < lec.slides.length - 1) {
        state.slideIndex += 1;
        saveState();
        renderLecture1Slides(container, tocPanel, lec);
      }
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (state.slideIndex > 0) {
        state.slideIndex -= 1;
        saveState();
        renderLecture1Slides(container, tocPanel, lec);
      }
    } else if (e.key === "g" || e.key === "G") {
      e.preventDefault();
      if (overviewModalOpen) {
        closeOverviewModal();
      } else {
        openOverviewModal(lec.slides, state.slideIndex, (nextIdx) => {
          state.slideIndex = nextIdx;
          saveState();
          renderLecture1Slides(container, tocPanel, lec);
        });
      }
    } else if (e.key === "n" || e.key === "N") {
      e.preventDefault();
      state.showSpeakerNotes = !state.showSpeakerNotes;
      saveState();
      renderLecture1Slides(container, tocPanel, lec);
    } else if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      document.body.classList.toggle("theater-mode");
      renderLecture1Slides(container, tocPanel, lec);
    }
  }

  function bindGlobalEvents() {
    document.addEventListener("click", (e) => {
      const copyCodeBtn = e.target.closest("[data-copy-code]");
      if (copyCodeBtn) {
        const block = copyCodeBtn.closest(".code-block");
        const codeEl = block && block.querySelector("pre code");
        if (codeEl) {
          copyText(codeEl.textContent, "Command / code copied");
          const old = copyCodeBtn.textContent;
          copyCodeBtn.textContent = "Copied ✓";
          setTimeout(() => (copyCodeBtn.textContent = old), 1300);
        }
        return;
      }

      const copyTextBtn = e.target.closest("[data-copy-text]");
      if (copyTextBtn) {
        const txt = copyTextBtn.getAttribute("data-copy-text");
        if (txt) copyText(txt, `Copied path: ${txt}`);
        return;
      }
    });

    document.addEventListener("keydown", handleSlideKeydown);

    const themeBtn = document.getElementById("theme-toggle");
    if (themeBtn) {
      themeBtn.addEventListener("click", () => {
        applyTheme(state.theme === "dark" ? "light" : "dark");
      });
    }

    const repoPathBtn = document.getElementById("repo-path-btn");
    if (repoPathBtn) {
      repoPathBtn.addEventListener("click", () => {
        const cur = getActiveLocalQemuRepo();
        const entered = prompt(
          "Optional: Enter your local QEMU repo path to open source links in VS Code.\n" +
            "Leave empty to use upstream QEMU GitLab URLs.\n" +
            "(Saved strictly in your browser localStorage.)",
          cur
        );
        if (entered === null) return;
        state.localQemuRepo = entered.trim().replace(/\/+$/, "");
        saveState();
        showToast(
          state.localQemuRepo
            ? "Source links now open in local VS Code"
            : "Source links reset to upstream QEMU GitLab"
        );
        renderCurrentRoute();
      });
    }

    const searchInp = document.getElementById("sidebar-search-input");
    if (searchInp) {
      let sTimer = null;
      searchInp.addEventListener("input", () => {
        clearTimeout(sTimer);
        sTimer = setTimeout(() => renderCurrentRoute(), 180);
      });
    }

    const menuBtn = document.getElementById("mobile-menu-btn");
    const backdrop = document.getElementById("sidebar-backdrop");
    if (menuBtn && backdrop) {
      menuBtn.addEventListener("click", () => {
        document.querySelector(".sidebar").classList.toggle("open");
        backdrop.classList.toggle("open");
      });
      backdrop.addEventListener("click", () => {
        document.querySelector(".sidebar").classList.remove("open");
        backdrop.classList.remove("open");
      });
    }

    window.addEventListener("hashchange", renderCurrentRoute);
  }

  function init() {
    if (!DATA) {
      document.getElementById("page-main").innerHTML =
        "<p>Failed to load <code>web/course-data.js</code>. Please run <code>python3 build_site.py</code> in the course root.</p>";
      return;
    }
    initSidebarPlannedLectures();
    bindGlobalEvents();
    applyTheme(state.theme);
    renderCurrentRoute();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
