/* CS 290Q Local Study Portal — Full 8-Lecture + Capstone Portal
 * Pure Vanilla JS (file:// & GitHub Pages safe, zero external dependencies)
 * Default Lecture View: Slides Mode (1-click toggle to full Notes Mode)
 */
(function () {
  "use strict";

  const DATA = window.QEMU_COURSE_DATA;
  const STORAGE_KEY = "cs290q_state_v2";
  const LEGACY_KEY = "cs290q_state_v1";

  const DEFAULT_STATE = {
    theme: "light",
    lectureViewMode: "slides", // "slides" (default) | "notes"
    slideIndices: {},          // { "1": 0, "2": 0, ... }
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
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_KEY);
      if (!raw) return structuredClone(DEFAULT_STATE);
      const p = JSON.parse(raw);
      const slideIndices = Object.assign({}, p.slideIndices || {});
      if (Number.isInteger(p.slideIndex) && slideIndices["1"] === undefined) {
        slideIndices["1"] = p.slideIndex;
      }
      return {
        theme: p.theme === "dark" ? "dark" : "light",
        lectureViewMode: p.lectureViewMode === "notes" ? "notes" : "slides",
        slideIndices,
        showSpeakerNotes: !!p.showSpeakerNotes,
        capstonePreviewUnlocked: !!p.capstonePreviewUnlocked,
        localQemuRepo: typeof p.localQemuRepo === "string" ? p.localQemuRepo.trim().replace(/\/+$/, "") : "",
        labs: p.labs || {},
        readings: p.readings || {},
        checkpoints: p.checkpoints || {},
        notes: p.notes || {},
      };
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  let state = loadState();
  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* ignore quota errors */
    }
  }

  function getSlideIndex(lecNum) {
    const val = state.slideIndices[String(lecNum)];
    return Number.isInteger(val) && val >= 0 ? val : 0;
  }

  function setSlideIndex(lecNum, idx) {
    state.slideIndices[String(lecNum)] = idx;
    saveState();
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

  function getLecture(num) {
    return (DATA && DATA.lectures || []).find((l) => l.number === Number(num)) || null;
  }

  function getLectureStats(lec) {
    const labTotal = lec.labs.items.length;
    const readTotal = lec.readingItems.length;
    const cpTotal = lec.checkpoints.length;
    const labDone = lec.labs.items.filter((x) => state.labs[x.id]).length;
    const readDone = lec.readingItems.filter((x) => state.readings[x.id]).length;
    const cpDone = lec.checkpoints.filter((x) => state.checkpoints[x.id]).length;
    const done = labDone + readDone + cpDone;
    const total = Math.max(1, labTotal + readTotal + cpTotal);
    return { done, total, pct: Math.round((done / total) * 100), labDone, labTotal, readDone, readTotal, cpDone, cpTotal };
  }

  function getCourseStats() {
    let done = 0, total = 0, labDone = 0, labTotal = 0, readDone = 0, readTotal = 0, cpDone = 0, cpTotal = 0, slideTotal = 0;
    (DATA.lectures || []).forEach((lec) => {
      const s = getLectureStats(lec);
      done += s.done; total += s.total;
      labDone += s.labDone; labTotal += s.labTotal;
      readDone += s.readDone; readTotal += s.readTotal;
      cpDone += s.cpDone; cpTotal += s.cpTotal;
      slideTotal += (lec.slides || []).length;
    });
    total = Math.max(1, total);
    return { done, total, pct: Math.round((done / total) * 100), labDone, labTotal, readDone, readTotal, cpDone, cpTotal, slideTotal };
  }

  function updateSidebarProgress() {
    const p = getCourseStats();
    const pctEl = document.getElementById("sidebar-progress-pct");
    const fillEl = document.getElementById("sidebar-progress-fill");
    const capPill = document.getElementById("nav-pill-capstone");
    const capIcon = document.getElementById("nav-capstone-icon");
    if (pctEl) pctEl.textContent = `${p.done}/${p.total} (${p.pct}%)`;
    if (fillEl) fillEl.style.width = `${p.pct}%`;
    if (capPill && DATA.capstone) {
      const met = DATA.capstone.prereqMetCount >= DATA.capstone.prereqs.length;
      capPill.textContent = met ? "Unlocked" : `${DATA.capstone.prereqMetCount}/${DATA.capstone.prereqs.length}`;
      if (capIcon) capIcon.textContent = met ? "🎧" : "🔒";
    }
  }

  /* =========================================================
   * 11 Interactive Widgets (Lectures 1–8 + Capstone)
   * ======================================================= */

  /* --- Lec 1 Widget: Ecosystem Filter --- */
  const ECO_ITEMS = [
    { name: "QEMU (TCG)", cats: ["all", "dbt"], lang: "C / Rust", mech: "Dynamic binary translation (JIT) + SoftMMU", crossArch: "Yes", scene: "Cross-arch dev, embedded emulation, Cortex-M firmware, legacy OS", rel: "Universal baseline emulator" },
    { name: "QEMU (KVM / HVF)", cats: ["all", "native"], lang: "C / Rust", mech: "Hardware-accelerated CPU + userspace device models", crossArch: "Same-arch", scene: "General cloud VMs, VFIO passthrough, live migration, Android Ranchu", rel: "General-purpose VMM workhorse" },
    { name: "crosvm", cats: ["all", "light"], lang: "Rust", mech: "KVM/pKVM + multi-process device sandbox + seccomp", crossArch: "Same-arch", scene: "ChromeOS, Android Cuttlefish, Android AVF/pKVM", rel: "Direct competitor (same-arch + VirtIO)" },
    { name: "Firecracker", cats: ["all", "light"], lang: "Rust", mech: "KVM + minimal VirtIO-MMIO (no PCI or BIOS)", crossArch: "Same-arch", scene: "Serverless microVMs (AWS Lambda / Fargate)", rel: "Targeted alternative (extreme cold-start & density)" },
    { name: "Cloud Hypervisor", cats: ["all", "light"], lang: "Rust", mech: "KVM/MSHV + modern VirtIO-PCI + rust-vmm", crossArch: "Same-arch", scene: "Modern cloud-native Linux VMs, hotplug, migration", rel: "Direct competitor (cloud VM subset)" },
    { name: "Apple Virtualization.framework", cats: ["all", "native"], lang: "Swift / Obj-C", mech: "High-level VMM wrapping HVF + built-in VirtIO devices", crossArch: "Same-arch", scene: "OrbStack, UTM, vfkit (distinct from low-level HVF)", rel: "Platform-native high-level alternative" },
    { name: "Xen / ESXi / Hyper-V", cats: ["all", "native"], lang: "C / C++", mech: "Type-1 bare-metal hypervisor", crossArch: "Same-arch", scene: "Enterprise private & public clouds", rel: "Peer layer (Xen historically reused QEMU devices)" },
    { name: "Docker / OCI Containers", cats: ["all", "container"], lang: "Go / C", mech: "Shared host kernel (namespaces + cgroups)", crossArch: "No (needs binfmt+QEMU)", scene: "Microservices (on macOS runs inside a hidden Linux VM)", rel: "Complementary layer (not a hardware VM)" },
    { name: "gVisor", cats: ["all", "container"], lang: "Go", mech: "Userspace kernel intercepting application syscalls", crossArch: "No", scene: "High-security multi-tenant container sandboxes", rel: "Middle ground (no full guest kernel)" },
    { name: "SEV-SNP / TDX / ARM CCA & pKVM", cats: ["all", "conf"], lang: "Silicon + FW + VMM", mech: "Hardware memory encryption; host outside trust boundary", crossArch: "Same-arch", scene: "Confidential cloud computing, Android AVF protected VMs", rel: "Security frontier (both QEMU & crosvm evolving)" },
  ];

  function createEcoWidget() {
    const wrap = document.createElement("div");
    wrap.className = "widget-card";
    const filters = [
      { id: "all", label: "All (10)" }, { id: "dbt", label: "Cross-Arch DBT" },
      { id: "light", label: "Lightweight Rust VMMs" }, { id: "native", label: "Platform & Type-1" },
      { id: "container", label: "Containers & Sandboxes" }, { id: "conf", label: "Confidential & Edge" },
    ];
    let active = "all";
    function draw() {
      const items = ECO_ITEMS.filter((it) => active === "all" || it.cats.includes(active));
      wrap.innerHTML = `
        <div class="widget-head"><div><div class="widget-tag">Interactive Map · 1.4</div><div class="widget-title">Virtualization Landscape Filter (QEMU vs crosvm & Peers)</div></div></div>
        <div class="pill-bar">${filters.map((f) => `<button type="button" class="filter-pill ${f.id === active ? "active" : ""}" data-eco="${f.id}">${f.label}</button>`).join("")}</div>
        <div class="eco-grid">${items.map((it) => `
          <div class="eco-item">
            <div class="eco-item-top"><span class="eco-name">${escapeHtml(it.name)}</span><span class="eco-lang">${escapeHtml(it.lang)}</span></div>
            <div class="eco-desc"><strong>Mechanism:</strong> ${escapeHtml(it.mech)} · <strong>Cross-arch:</strong> ${escapeHtml(it.crossArch)}</div>
            <div class="eco-desc"><strong>Use cases:</strong> ${escapeHtml(it.scene)}</div>
            <div class="eco-rel">→ ${escapeHtml(it.rel)}</div>
          </div>`).join("")}</div>`;
      wrap.querySelectorAll("[data-eco]").forEach((btn) => btn.addEventListener("click", () => { active = btn.getAttribute("data-eco"); draw(); }));
    }
    draw();
    return wrap;
  }

  /* --- Lec 1 Widget: MachineInitPhase Stepper --- */
  const INIT_PHASES = [
    { num: 0, name: "PHASE_NO_MACHINE", short: "NO_MACHINE", site: "Process entry state", relPath: "include/hw/core/qdev.h", line: "1129", desc: "qemu_init() starts, initializes subsystems, acquires initial BQL, and runs two-pass CLI parsing.", accel: "NULL", infoCpus: false, preconfig: false, note: "current_machine is still NULL" },
    { num: 1, name: "PHASE_MACHINE_CREATED", short: "MACHINE_CREATED", site: "system/vl.c:3819", relPath: "system/vl.c", line: "3819", desc: "qemu_create_machine() finishes and machine options are applied; ready to configure accelerators.", accel: "NULL", infoCpus: false, preconfig: false, note: "Machine properties readable" },
    { num: 2, name: "PHASE_ACCEL_CREATED", short: "ACCEL_CREATED", site: "system/vl.c:3826", relPath: "system/vl.c", line: "3826", desc: "configure_accelerators() completes (tcg / hvf), registering machine & accel compat/global properties.", accel: "Ready (tcg/hvf)", infoCpus: false, preconfig: false, note: "Earlier QOM objects miss compat props" },
    { num: 3, name: "PHASE_LATE_BACKENDS_CREATED", short: "LATE_BACKENDS", site: "system/vl.c:3856", relPath: "system/vl.c", line: "3856", desc: "Compat-aware backends and migration_object_init() finish. --preconfig pauses QEMU right here!", accel: "Ready (tcg/hvf)", infoCpus: false, preconfig: true, note: "--preconfig pause point (exit_preconfig)" },
    { num: 4, name: "PHASE_MACHINE_INITIALIZED", short: "INITIALIZED", site: "hw/core/machine.c:1709", relPath: "hw/core/machine.c", line: "1709", desc: "qmp_x_exit_preconfig() runs machine_run_board_init(); CPUs, RAM, GICv3, PL011, and buses exist.", accel: "Ready", infoCpus: true, preconfig: false, note: "Devices added here are cold-plugged" },
    { num: 5, name: "PHASE_MACHINE_READY", short: "READY", site: "hw/core/machine.c:1757", relPath: "hw/core/machine.c", line: "1757", desc: "qdev_machine_creation_done() finishes; vCPUs may start. -S pauses RunState in prelaunch.", accel: "Ready", infoCpus: true, preconfig: false, note: "Future devices are hot-plugged" },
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
          <div><div class="widget-tag">Interactive State Machine · 2.2</div><div class="widget-title">MachineInitPhase 6-Stage Stepper</div></div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-sm" data-step="-1" ${idx === 0 ? "disabled" : ""}>← Prev</button>
            <button type="button" class="btn btn-sm btn-primary" data-step="1" ${idx === INIT_PHASES.length - 1 ? "disabled" : ""}>Next →</button>
          </div>
        </div>
        <div class="stepper-rail">${INIT_PHASES.map((s, i) => `<button type="button" class="step-node ${i === idx ? "active" : i < idx ? "done" : ""}" data-idx="${i}"><span class="step-idx">#${s.num}${s.preconfig ? " · ⏸" : ""}</span><span class="step-short">${s.short}</span></button>`).join("")}</div>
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
      wrap.querySelectorAll("[data-idx]").forEach((b) => b.addEventListener("click", () => { idx = Number(b.getAttribute("data-idx")); draw(); }));
      wrap.querySelectorAll("[data-step]").forEach((b) => b.addEventListener("click", () => { const n = idx + Number(b.getAttribute("data-step")); if (n >= 0 && n < INIT_PHASES.length) { idx = n; draw(); } }));
    }
    draw();
    return wrap;
  }

  /* --- Lec 1 Widget: BQL Visualizer --- */
  const BQL_STATES = [
    { label: "1. qemu_init()", owner: "Main Thread (thread #1)", order: "replay_mutex -> BQL (held)", summary: "qemu_init_subsystems() acquires the initial BQL so newly spawned vCPU threads wait until setup finishes.", tMain: { text: "Running qemu_init() · holds BQL", cls: "holds-lock" }, tLoop: { text: "Not yet created", cls: "" }, tVcpu: { text: "Waiting on init / BQL", cls: "" } },
    { label: "2. macOS Handoff", owner: "Transferring -> qemu_main", order: "bql_unlock() then replay_mutex_unlock()", summary: "CONFIG_DARWIN reserves the main thread for CFRunLoopRun(), so main() unlocks both mutexes and spawns qemu_main.", tMain: { text: "Running CFRunLoopRun() (no lock)", cls: "" }, tLoop: { text: "Re-acquires BQL -> qemu_main_loop()", cls: "holds-lock" }, tVcpu: { text: "Ready (lock-free or paused by -S)", cls: "running-free" } },
    { label: "3. main_loop_wait() Sleep", owner: "FREE (unlocked)", order: "BQL dropped during qemu_poll_ns()", summary: "os_host_main_loop_wait() collects FDs and timer deadlines, then drops BQL while sleeping.", tMain: { text: "Running CFRunLoopRun() (no lock)", cls: "" }, tLoop: { text: "Sleeping in qemu_poll_ns() · unlocked", cls: "" }, tVcpu: { text: "Executing guest lock-free (TCG/HVF)", cls: "running-free" } },
    { label: "4. PL011 MMIO Exit", owner: "vCPU #0 Thread", order: "vCPU locks BQL -> callback -> unlock", summary: "Guest writes 0x09000000 (PL011). vCPU grabs the free BQL, runs pl011_write(), then unlocks immediately.", tMain: { text: "Running CFRunLoopRun() (no lock)", cls: "" }, tLoop: { text: "Polling (waits briefly if woken now)", cls: "" }, tVcpu: { text: "Running MMIO callback · holds BQL", cls: "holds-lock" } },
  ];

  function createBqlVisualizer() {
    const wrap = document.createElement("div");
    wrap.className = "widget-card";
    let idx = 0;
    function draw() {
      const s = BQL_STATES[idx];
      wrap.innerHTML = `
        <div class="widget-head">
          <div><div class="widget-tag">Concurrency Visualizer · 3.3</div><div class="widget-title">macOS Threading & BQL Ownership Flow</div></div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-sm" data-bql-step="-1" ${idx === 0 ? "disabled" : ""}>← Prev</button>
            <button type="button" class="btn btn-sm btn-primary" data-bql-step="1" ${idx === BQL_STATES.length - 1 ? "disabled" : ""}>Next →</button>
          </div>
        </div>
        <div class="pill-bar">${BQL_STATES.map((st, i) => `<button type="button" class="filter-pill ${i === idx ? "active" : ""}" data-bql="${i}">${st.label}</button>`).join("")}</div>
        <div class="bql-owner-banner"><span><strong>BQL Owner:</strong> <code style="color:var(--accent);font-weight:700;">${escapeHtml(s.owner)}</code></span><span style="font-size:12px;color:var(--text-muted);">Order: <code>${escapeHtml(s.order)}</code></span></div>
        <div class="bql-grid">
          <div class="thread-box ${s.tMain.cls}"><div class="thread-name">Main Thread (macOS UI)</div><div class="thread-state">${escapeHtml(s.tMain.text)}</div></div>
          <div class="thread-box ${s.tLoop.cls}"><div class="thread-name">qemu_main Thread</div><div class="thread-state">${escapeHtml(s.tLoop.text)}</div></div>
          <div class="thread-box ${s.tVcpu.cls}"><div class="thread-name">vCPU #0 Thread</div><div class="thread-state">${escapeHtml(s.tVcpu.text)}</div></div>
        </div>
        <p style="margin:6px 0 0;font-size:13.5px;color:var(--text-muted);">${escapeHtml(s.summary)}</p>`;
      wrap.querySelectorAll("[data-bql]").forEach((b) => b.addEventListener("click", () => { idx = Number(b.getAttribute("data-bql")); draw(); }));
      wrap.querySelectorAll("[data-bql-step]").forEach((b) => b.addEventListener("click", () => { const n = idx + Number(b.getAttribute("data-bql-step")); if (n >= 0 && n < BQL_STATES.length) { idx = n; draw(); } }));
    }
    draw();
    return wrap;
  }

  /* --- Lec 2 Widget: QOM Lifecycle & Composition Tree --- */
  function createQomWidget() {
    const wrap = document.createElement("div");
    wrap.className = "widget-card";
    let tab = "lifecycle";
    const stages = [
      { title: "1. type_register_static()", rule: "Compile-time metadata", note: "Adds TypeInfo into QEMU's global hash table. Zero heap allocations." },
      { title: "2. object_new() -> instance_init()", rule: "MUST NOT fail / zero side effects", note: "Invoked by `-device pl011,help`! Only register properties and default fields." },
      { title: "3. Property setters", rule: "Pre-realize config", note: "CLI `-device prop=val` or board helper `qdev_prop_set_*()` configures static options." },
      { title: "4. qdev_realize() -> dc->realize()", rule: "May fail (Error **errp)", note: "Validates props, maps MMIO, wires IRQs, realizes child buses, locks static props read-only." },
    ];
    const qomTree = `/machine (virt-12.0-machine)
  /fw_cfg (fw_cfg_mem)               [child<>]
    /fwcfg.data[0] (memory-region)
    /fwcfg.ctl[0]  (memory-region)
  /unattached (container)
    /device[0] (cortex-a57-arm-cpu)  [child<>]
      /unnamed-gpio-in[0..5] (irq)
    /device[...](pl011)              [child<>]
    /device[...](virtio-mmio)        [child<>]
      /virtio-mmio-bus.0             [child<>]`;
    const qdevTree = `bus: main-system-bus (type System)
  dev: platform-bus-device (64 IRQs, 32 MiB MMIO)
  dev: fw_cfg_mem (mmio 0x09020000..0x09020017)
  dev: virtio-mmio (mmio 0x0a003e00/0x200, ioeventfd=true)
    bus: virtio-mmio-bus.31
  ... (32 virtio-mmio slots total)
  dev: virtio-mmio (mmio 0x0a000000/0x200, ioeventfd=true)
    bus: virtio-mmio-bus.0`;
    function draw() {
      wrap.innerHTML = `
        <div class="widget-head"><div><div class="widget-tag">Interactive Explorer · Lec 2</div><div class="widget-title">QOM/qdev Lifecycle & ARM virt Composition Trees</div></div></div>
        <div class="pill-bar">
          <button type="button" class="filter-pill ${tab === "lifecycle" ? "active" : ""}" data-qt="lifecycle">4-Stage Lifecycle</button>
          <button type="button" class="filter-pill ${tab === "qom" ? "active" : ""}" data-qt="qom">info qom-tree (Ownership)</button>
          <button type="button" class="filter-pill ${tab === "qdev" ? "active" : ""}" data-qt="qdev">info qtree (Bus Topology)</button>
        </div>
        ${
          tab === "lifecycle"
            ? `<div class="eco-grid">${stages.map((s) => `<div class="eco-item"><div class="eco-name">${escapeHtml(s.title)}</div><div class="eco-rel" style="margin:3px 0;">${escapeHtml(s.rule)}</div><div class="eco-desc">${escapeHtml(s.note)}</div></div>`).join("")}</div>`
            : `<div class="tree-box">${escapeHtml(tab === "qom" ? qomTree : qdevTree)}</div>`
        }`;
      wrap.querySelectorAll("[data-qt]").forEach((b) => b.addEventListener("click", () => { tab = b.getAttribute("data-qt"); draw(); }));
    }
    draw();
    return wrap;
  }

  /* --- Lec 3 Widget: FlatView GPA Lookup Simulator --- */
  const MEM_PROBES = [
    { gpa: "0x00000000", region: "virt.flash0", type: "romd", base: "0x00000000", offset: "0x00000000", hvf: "Mapped R-X (hv_vm_map)", note: "Reads/fetches execute from host memory; writes trap to CFI flash ops." },
    { gpa: "0x08000000", region: "gicv3_dist", type: "i/o (MMIO)", base: "0x08000000", offset: "0x00000000", hvf: "Unmapped (traps!)", note: "Pure MMIO — dispatches to GICv3 distributor read/write callbacks." },
    { gpa: "0x09000000", region: "pl011", type: "i/o (MMIO)", base: "0x09000000", offset: "0x00000000", hvf: "Unmapped (traps!)", note: "PL011 DR register: write 0x41 emits 'A' via pl011_write(offset=0)." },
    { gpa: "0x0a000050", region: "virtio-mmio[0]", type: "i/o (MMIO)", base: "0x0a000000", offset: "0x00000050", hvf: "Unmapped (or ioeventfd)", note: "QueueNotify doorbell offset 0x50 triggers virtio_queue_notify()." },
    { gpa: "0x40100000", region: "mach-virt.ram", type: "ram", base: "0x40000000", offset: "0x00100000", hvf: "Mapped RWX (hv_vm_map)", note: "Our 8-instruction bare-metal payload sits safely past the DTB at 0x40000000." },
    { gpa: "0x99990000", region: "unmapped", type: "unassigned", base: "—", offset: "—", hvf: "Unmapped (aborts!)", note: "Hits unassigned_mem_ops -> logs guest error or raises Data Abort." },
  ];

  function createMemoryWidget() {
    const wrap = document.createElement("div");
    wrap.className = "widget-card";
    let idx = 2;
    function draw() {
      const m = MEM_PROBES[idx];
      const isRam = m.type === "ram" || m.type === "romd";
      wrap.innerHTML = `
        <div class="widget-head"><div><div class="widget-tag">Interactive Simulator · Lec 3</div><div class="widget-title">FlatView GPA Lookup & Dispatch Tracer</div></div></div>
        <div class="pill-bar">${MEM_PROBES.map((p, i) => `<button type="button" class="filter-pill ${i === idx ? "active" : ""}" data-mp="${i}">${p.gpa} (${p.region})</button>`).join("")}</div>
        <div class="detail-panel">
          <div class="kv-row" style="margin-top:0;">
            <span class="kv-chip">GPA: <code>${m.gpa}</code></span>
            <span class="kv-chip">Region: <strong>${m.region}</strong></span>
            <span class="kv-chip">Base: <code>${m.base}</code></span>
            <span class="kv-chip">Relative offset: <code>${m.offset}</code></span>
            <span class="kv-chip ${isRam ? "ok" : "warn"}">HVF Stage-2: ${m.hvf}</span>
          </div>
          <p style="margin:10px 0 0;font-size:13.5px;color:var(--text-muted);">${escapeHtml(m.note)}</p>
        </div>`;
      wrap.querySelectorAll("[data-mp]").forEach((b) => b.addEventListener("click", () => { idx = Number(b.getAttribute("data-mp")); draw(); }));
    }
    draw();
    return wrap;
  }

  /* --- Lec 4 Widget: AArch64 -> TCG IR -> can_do_io Stepper --- */
  const TCG_STEPS = [
    { label: "0x40100000 · mov x1", insn: "mov x1, #0x09000000  (0xd2a12001)", ir: "st8_i32 $0x0,env,-0x10  (can_do_io = 0)\nmov_i64 x1,$0x9000000", note: "TB #1 starts optimistically assuming RAM accesses (can_do_io = 0)." },
    { label: "0x40100004 · mov w2", insn: "mov w2, #0x41 ('A')  (0x52800822)", ir: "mov_i64 x2,$0x41", note: "Loads ASCII 'A' into TCG virtual register x2." },
    { label: "0x40100008 · str w2 (TB #1)", insn: "str w2, [x1]  (0xb9000022)", ir: "mov_i64 loc4,x1\nmov_i64 loc5,loc4\nqemu_st_i64 x2,loc5,noat+al+leul,2", note: "At runtime x1=0x09000000 hits TLB_MMIO while can_do_io=0 -> ABORT & RE-TRANSLATE!" },
    { label: "0x40100008 · TB #2 (I/O!)", insn: "str w2, [x1]  (single-insn TB)", ir: "st8_i32 $0x1,env,-0x10  (can_do_io = 1!)\nmov_i64 loc0,x1\nmov_i64 loc1,loc0\nqemu_st_i64 x2,loc1,noat+al+leul,2", note: "Re-translated as a 1-instruction TB with can_do_io = 1 so pl011_write() runs safely with exact PC." },
    { label: "0x40100018 · movk x0", insn: "movk x0, #0x8400, lsl #16  (0xf2b08000)", ir: "deposit_i64 x0,x0,$0x8400,$0x10,$0x10", note: "Sets x0 = 0x84000008 (PSCI SYSTEM_OFF) using host-independent bitfield deposit." },
    { label: "0x4010001c · hvc #0", insn: "hvc #0  (0xd4000002)", ir: "call pre_hvc,$0x0,$0,env\ncall exception_with_syndrome_el,...,$0x5a000000,$0x2\nexit_tb $0x...", note: "Hypercall delegates straight to C helper function -> clean VM shutdown." },
  ];

  function createTcgIrWidget() {
    const wrap = document.createElement("div");
    wrap.className = "widget-card";
    let idx = 0;
    function draw() {
      const s = TCG_STEPS[idx];
      wrap.innerHTML = `
        <div class="widget-head">
          <div><div class="widget-tag">Live IR Capture · Lec 4</div><div class="widget-title">AArch64 -> TCG IR -> can_do_io Re-Translation</div></div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-sm" data-ti-step="-1" ${idx === 0 ? "disabled" : ""}>← Prev</button>
            <button type="button" class="btn btn-sm btn-primary" data-ti-step="1" ${idx === TCG_STEPS.length - 1 ? "disabled" : ""}>Next →</button>
          </div>
        </div>
        <div class="pill-bar">${TCG_STEPS.map((st, i) => `<button type="button" class="filter-pill ${i === idx ? "active" : ""}" data-ti="${i}">${st.label}</button>`).join("")}</div>
        <div class="detail-panel">
          <div style="font-family:var(--font-mono);font-size:13px;font-weight:700;color:var(--accent);">${escapeHtml(s.insn)}</div>
          <div class="tree-box" style="margin-top:8px;">${escapeHtml(s.ir)}</div>
          <p style="margin:8px 0 0;font-size:13.5px;color:var(--text-muted);">${escapeHtml(s.note)}</p>
        </div>`;
      wrap.querySelectorAll("[data-ti]").forEach((b) => b.addEventListener("click", () => { idx = Number(b.getAttribute("data-ti")); draw(); }));
      wrap.querySelectorAll("[data-ti-step]").forEach((b) => b.addEventListener("click", () => { const n = idx + Number(b.getAttribute("data-ti-step")); if (n >= 0 && n < TCG_STEPS.length) { idx = n; draw(); } }));
    }
    draw();
    return wrap;
  }

  /* --- Lec 5 Widget: SoftMMU & Block Chaining Visualizer --- */
  const SOFTMMU_MODES = [
    { id: "hit", label: "RAM TLB Hit (Fast Path)", hops: ["Inline TLB Index & Tag Check", "Tag Match -> addend", "Direct Host DRAM Load/Store"], badge: "Zero C calls (~few insns)", cls: "ok", desc: "99%+ of guest memory accesses hit the inline CPUTLBEntry and compute `hva = gva + entry.addend` right inside generated host code." },
    { id: "miss", label: "TLB Miss (Slow Path)", hops: ["Inline Tag Mismatch", "tlb_fill_align() walks guest PT", "tlb_set_page_full() caches entry"], badge: "C helper (amortized)", cls: "warn", desc: "Calls cputlb.c slow path to walk guest page tables (or inject a guest page fault), then refills the software TLB for future fast hits." },
    { id: "mmio", label: "TLB_MMIO Tag Hit", hops: ["Inline Check Sees TLB_MMIO", "do_ld/st_mmio_beN() + bql_lock()", "memory_region_dispatch_read/write()"], badge: "Device Callback + BQL", cls: "no", desc: "No RAM addend exists — traps to C helper, acquires BQL briefly, invokes PL011/GIC callback, and resumes." },
    { id: "chain", label: "Direct Block Chaining", hops: ["TB #A Finishes Direct Branch", "tb_add_jump() Patched Host Jump", "TB #B Executes Immediately"], badge: "Skips cpu_exec_loop()", cls: "ok", desc: "Bypasses C loop round-trips and tb_lookup() hashing completely until `cpu_exit()` unlinks/interrupts execution." },
  ];

  function createSoftmmuWidget() {
    const wrap = document.createElement("div");
    wrap.className = "widget-card";
    let idx = 0;
    function draw() {
      const m = SOFTMMU_MODES[idx];
      wrap.innerHTML = `
        <div class="widget-head">
          <div><div class="widget-tag">Interactive Visualizer · Lec 5</div><div class="widget-title">SoftMMU Paths & Direct Block Chaining</div></div>
          <span class="kv-chip ${m.cls}">${escapeHtml(m.badge)}</span>
        </div>
        <div class="pill-bar">${SOFTMMU_MODES.map((it, i) => `<button type="button" class="filter-pill ${i === idx ? "active" : ""}" data-sm="${i}">${it.label}</button>`).join("")}</div>
        <div class="pipe-flow">
          <div class="pipe-node highlight"><div class="pipe-node-label">Step 1</div><div class="pipe-node-title">${escapeHtml(m.hops[0])}</div></div>
          <div class="pipe-arrow">→</div>
          <div class="pipe-node"><div class="pipe-node-label">Step 2</div><div class="pipe-node-title">${escapeHtml(m.hops[1])}</div></div>
          <div class="pipe-arrow">→</div>
          <div class="pipe-node ${m.cls === "no" ? "warn-box" : "highlight"}"><div class="pipe-node-label">Step 3</div><div class="pipe-node-title">${escapeHtml(m.hops[2])}</div></div>
        </div>
        <p style="margin:6px 0 0;font-size:13.5px;color:var(--text-muted);">${escapeHtml(m.desc)}</p>`;
      wrap.querySelectorAll("[data-sm]").forEach((b) => b.addEventListener("click", () => { idx = Number(b.getAttribute("data-sm")); draw(); }));
    }
    draw();
    return wrap;
  }

  /* --- Lec 6 Widget: HVF EC_DATAABORT Syndrome Decoder --- */
  function createHvfKvmWidget() {
    const wrap = document.createElement("div");
    wrap.className = "widget-card";
    let view = "syndrome";
    const fields = [
      { k: "va / pa", v: "0x09000000", n: "Faulting GPA matching PL011 DR (unmapped in Stage-2)." },
      { k: "isv", v: "1 (Valid)", n: "Hardware decoded the instruction syndrome in ESR_EL2." },
      { k: "iswrite", v: "1 (Store)", n: "Instruction is a store (str w2, [x1])." },
      { k: "s1ptw", v: "0", n: "Not caused by a Stage-1 page-table walk." },
      { k: "len", v: "4 bytes", n: "32-bit MMIO store width." },
      { k: "srt", v: "2 (w2/x2)", n: "Reads w2 = 0x41 ('A') directly without decoding bytes!" },
    ];
    function draw() {
      wrap.innerHTML = `
        <div class="widget-head"><div><div class="widget-tag">Live Syndrome Decoder · Lec 6</div><div class="widget-title">HVF EC_DATAABORT Trace & KVM Comparison</div></div></div>
        <div class="pill-bar">
          <button type="button" class="filter-pill ${view === "syndrome" ? "active" : ""}" data-hk="syndrome">ESR_EL2 Syndrome Fields</button>
          <button type="button" class="filter-pill ${view === "cmp" ? "active" : ""}" data-hk="cmp">HVF vs KVM Calls</button>
        </div>
        ${
          view === "syndrome"
            ? `<div class="tree-box" style="margin-bottom:8px;">hvf_data_abort: [va=0x09000000 pa=0x09000000 isv=1 iswrite=1 s1ptw=0 len=4 srt=2]
pl011_write addr 0x000 value 0x00000041 reg DR   --> emits 'A', then PC += 4</div>
               <div class="syndrome-grid">${fields.map((f) => `<div class="syndrome-cell"><div class="syndrome-key">${f.k}</div><div class="syndrome-val">${f.v}</div><div class="syndrome-note">${f.n}</div></div>`).join("")}</div>`
            : `<div class="eco-grid">
                 <div class="eco-item"><div class="eco-name">HVF (macOS arm64)</div><div class="eco-desc"><strong>Map RAM:</strong> hv_vm_map() (hvf-all.c:135)<br><strong>Run vCPU:</strong> hv_vcpu_run() (hvf.c:2633)<br><strong>MMIO Exit:</strong> EC_DATAABORT (hvf.c:2403)<br><strong>GIC:</strong> Userspace QEMU</div></div>
                 <div class="eco-item"><div class="eco-name">KVM (Linux)</div><div class="eco-desc"><strong>Map RAM:</strong> KVM_SET_USER_MEMORY_REGION<br><strong>Run vCPU:</strong> ioctl(KVM_RUN) (kvm-all.c:3453)<br><strong>MMIO Exit:</strong> KVM_EXIT_MMIO (kvm-all.c:3545)<br><strong>GIC:</strong> Optional in-kernel irqchip</div></div>
               </div>`
        }`;
      wrap.querySelectorAll("[data-hk]").forEach((b) => b.addEventListener("click", () => { view = b.getAttribute("data-hk"); draw(); }));
    }
    draw();
    return wrap;
  }

  /* --- Lec 7 Widget: Virtqueue + IOThread Stepper --- */
  const VQ_STEPS = [
    { label: "1. Guest Writes Descriptor", who: "Guest Driver", ring: "Descriptor Table", note: "Driver populates guest RAM address, length, and flags for the I/O buffer." },
    { label: "2. Publish to Avail Ring", who: "Guest Driver", ring: "Avail Ring (guest-owned)", note: "Writes descriptor head index and advances avail->idx with a memory barrier." },
    { label: "3. Doorbell Kick", who: "Guest -> ioeventfd", ring: "QueueNotify (0x50)", note: "Wakes the dedicated IOThread directly outside the BQL (virtio_queue_notify)." },
    { label: "4. Backend Pops & Runs I/O", who: "IOThread (AioContext)", ring: "virtqueue_pop()", note: "Reads descriptors, executes async disk/socket/RootCanal I/O without holding BQL." },
    { label: "5. Push Used Ring & IRQ", who: "IOThread -> GICv3/irqfd", ring: "Used Ring (host-owned)", note: "Writes completed len via virtqueue_push() and raises an interrupt back to the guest." },
  ];

  function createVirtioWidget() {
    const wrap = document.createElement("div");
    wrap.className = "widget-card";
    let idx = 0;
    function draw() {
      const s = VQ_STEPS[idx];
      wrap.innerHTML = `
        <div class="widget-head">
          <div><div class="widget-tag">Interactive Flow · Lec 7</div><div class="widget-title">Split Virtqueue & IOThread Data-Plane Cycle</div></div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-sm" data-vq-step="-1" ${idx === 0 ? "disabled" : ""}>← Prev</button>
            <button type="button" class="btn btn-sm btn-primary" data-vq-step="1" ${idx === VQ_STEPS.length - 1 ? "disabled" : ""}>Next →</button>
          </div>
        </div>
        <div class="pill-bar">${VQ_STEPS.map((st, i) => `<button type="button" class="filter-pill ${i === idx ? "active" : ""}" data-vq="${i}">${st.label}</button>`).join("")}</div>
        <div class="detail-panel">
          <div class="kv-row" style="margin-top:0;">
            <span class="kv-chip ok">Actor: <strong>${escapeHtml(s.who)}</strong></span>
            <span class="kv-chip">Target: <code>${escapeHtml(s.ring)}</code></span>
            <span class="kv-chip warn">BQL Held: <strong>NO (IOThread fast path)</strong></span>
          </div>
          <p style="margin:10px 0 0;font-size:13.5px;color:var(--text-muted);">${escapeHtml(s.note)}</p>
        </div>`;
      wrap.querySelectorAll("[data-vq]").forEach((b) => b.addEventListener("click", () => { idx = Number(b.getAttribute("data-vq")); draw(); }));
      wrap.querySelectorAll("[data-vq-step]").forEach((b) => b.addEventListener("click", () => { const n = idx + Number(b.getAttribute("data-vq-step")); if (n >= 0 && n < VQ_STEPS.length) { idx = n; draw(); } }));
    }
    draw();
    return wrap;
  }

  /* --- Lec 8 Widget: Interactive qtest Simulator --- */
  function createQtestWidget() {
    const wrap = document.createElement("div");
    wrap.className = "widget-card";
    let myRegVal = 0;
    let irqLevel = 0;
    let logLines = ["[I] OPENED  (simulated -accel qtest -qtest stdio)"];

    function runCmd(cmd) {
      if (cmd === "read-fr") {
        logLines.push("[R] readl 0x09000018");
        logLines.push("    trace pl011_read addr 0x018 value 0x00000090 reg FR");
        logLines.push("[S] OK 0x0000000000000090  (TXFE | RXFE)");
      } else if (cmd === "write-h") {
        logLines.push("[R] writel 0x09000000 0x48");
        logLines.push("    trace pl011_write addr 0x000 value 0x00000048 reg DR ('H')");
        logLines.push("[S] OK");
      } else if (cmd === "myreg-on") {
        myRegVal = 0x1;
        irqLevel = 1;
        logLines.push("[R] writel 0x0f000000 0x1  (my-reg)");
        logLines.push("    qemu_set_irq(s->irq, 1) -> IRQ HIGH!");
        logLines.push("[S] OK");
      } else if (cmd === "myreg-off") {
        myRegVal = 0x0;
        irqLevel = 0;
        logLines.push("[R] writel 0x0f000000 0x0  (my-reg)");
        logLines.push("    qemu_set_irq(s->irq, 0) -> IRQ LOW");
        logLines.push("[S] OK");
      } else if (cmd === "myreg-read") {
        const hex = "0x" + myRegVal.toString(16).padStart(16, "0");
        logLines.push("[R] readl 0x0f000000  (my-reg)");
        logLines.push(`[S] OK ${hex}`);
      } else if (cmd === "clear") {
        logLines = ["[I] OPENED  (console cleared)"];
      }
      if (logLines.length > 14) logLines = logLines.slice(-14);
      draw();
    }

    function draw() {
      wrap.innerHTML = `
        <div class="widget-head">
          <div><div class="widget-tag">Interactive Wire Console · Lec 8</div><div class="widget-title">qtest PL011 & Custom my-reg MMIO Simulator</div></div>
          <div style="display:flex;gap:6px;">
            <span class="kv-chip">my-reg: <code>0x${myRegVal.toString(16)}</code></span>
            <span class="kv-chip ${irqLevel ? "warn" : "ok"}">IRQ: <strong>${irqLevel ? "HIGH (1)" : "LOW (0)"}</strong></span>
          </div>
        </div>
        <div class="pill-bar">
          <button type="button" class="btn btn-sm" data-qc="read-fr">readl 0x09000018 (PL011 FR)</button>
          <button type="button" class="btn btn-sm" data-qc="write-h">writel 0x09000000 0x48 ('H')</button>
          <button type="button" class="btn btn-sm btn-primary" data-qc="myreg-on">writel my-reg 0x1 (IRQ↑)</button>
          <button type="button" class="btn btn-sm" data-qc="myreg-off">writel my-reg 0x0 (IRQ↓)</button>
          <button type="button" class="btn btn-sm" data-qc="myreg-read">readl my-reg</button>
          <button type="button" class="btn btn-sm" data-qc="clear">Clear</button>
        </div>
        <div class="qtest-console">${escapeHtml(logLines.join("\n"))}</div>`;
      wrap.querySelectorAll("[data-qc]").forEach((b) => b.addEventListener("click", () => runCmd(b.getAttribute("data-qc"))));
    }
    draw();
    return wrap;
  }

  /* --- Capstone Widget: Pixel Phone + Pixel Buds --- */
  const PIXEL_LEVELS = [
    { label: "Level 1 · Protocol Twin (Recommended)", badge: "Feasibility: High (used in CI)", badgeCls: "ok", budTitle: "RootCanal Peripheral / Google Bumble", budDesc: "No second VM required. Host Python/C++ stack simulates BLE advertising, Fast Pair (GFPS), A2DP, HFP, and LE Audio (LC3).", budCls: "highlight", linkDesc: "Link Layer / TCP HCI", crosvmNote: "Phone runs cleanly on crosvm or QEMU; the earbud side needs no VM at all.", bottleneck: "Cannot execute real earbud MCU firmware binaries or test proprietary phone silicon features." },
    { label: "Level 2 · MCU Firmware Emulation", badge: "Feasibility: Medium", badgeCls: "warn", budTitle: "QEMU TCG (qemu-system-arm) / Renode", budDesc: "Runs real RTOS/bare-metal firmware on a Cortex-M-class wireless MCU, bridging virtual UART/HCI into RootCanal.", budCls: "highlight", linkDesc: "HCI / UART Bridge", crosvmNote: "Never use crosvm for earbud firmware: no Linux, no KVM/EL2, no VirtIO, and crosvm has no TCG engine.", bottleneck: "Undocumented proprietary SoC peripherals (requires stubs / HALucination); slow TCG causes audio clock drift." },
    { label: "Level 3 · DSP / RF / Acoustic Physics", badge: "Feasibility: Low (beyond VMMs)", badgeCls: "no", budTitle: "Vendor DSP Sim / SystemC / RTL / HIL", budDesc: "ANC algorithms on proprietary audio DSPs, us-level L/R clock sync, 2.4 GHz multipath fading, and acoustic feedback.", budCls: "warn-box", linkDesc: "Physical RF channel or HIL", crosvmNote: "Neither QEMU nor crosvm fits this tier; teams use vendor DSP simulators or Hardware-in-the-Loop (HIL).", bottleneck: "No physical acoustic/RF medium; proprietary DSP ISAs rarely have public emulator backends." },
  ];

  function createPixelWidget() {
    const wrap = document.createElement("div");
    wrap.className = "widget-card";
    let activeIdx = 0;
    function draw() {
      const lv = PIXEL_LEVELS[activeIdx];
      wrap.innerHTML = `
        <div class="widget-head"><div><div class="widget-tag">Interactive Architecture · Capstone</div><div class="widget-title">Pixel Phone + Pixel Buds Fidelity Switcher</div></div><span class="kv-chip ${lv.badgeCls}">${escapeHtml(lv.badge)}</span></div>
        <div class="pill-bar">${PIXEL_LEVELS.map((p, i) => `<button type="button" class="filter-pill ${i === activeIdx ? "active" : ""}" data-px="${i}">${escapeHtml(p.label)}</button>`).join("")}</div>
        <div class="pipe-flow">
          <div class="pipe-node highlight"><div class="pipe-node-label">Left · Virtual Phone</div><div class="pipe-node-title">Cuttlefish (crosvm / QEMU)</div><div class="pipe-node-desc">Android Guest → Bluetooth Stack → <code>virtio-bt</code> driver running on same-arch KVM.</div></div>
          <div class="pipe-arrow">⇄</div>
          <div class="pipe-node"><div class="pipe-node-label">Middle · Virtual Air</div><div class="pipe-node-title">AOSP RootCanal</div><div class="pipe-node-desc">Host virtual BT controller + Link Layer router connecting <code>virtio-bt</code> via <code>${escapeHtml(lv.linkDesc)}</code>.</div></div>
          <div class="pipe-arrow">⇄</div>
          <div class="pipe-node ${lv.budCls}"><div class="pipe-node-label">Right · Virtual Earbuds</div><div class="pipe-node-title">${escapeHtml(lv.budTitle)}</div><div class="pipe-node-desc">${escapeHtml(lv.budDesc)}</div></div>
        </div>
        <div class="detail-panel" style="font-size:13px;">
          <p style="margin:0 0 6px;"><strong>Why not "crosvm everywhere":</strong> ${escapeHtml(lv.crosvmNote)}</p>
          <p style="margin:0;color:var(--text-muted);"><strong>Primary bottleneck:</strong> ${escapeHtml(lv.bottleneck)}</p>
        </div>`;
      wrap.querySelectorAll("[data-px]").forEach((b) => b.addEventListener("click", () => { activeIdx = Number(b.getAttribute("data-px")); draw(); }));
    }
    draw();
    return wrap;
  }

  const WIDGET_FACTORIES = {
    eco: createEcoWidget,
    phase: createPhaseStepper,
    bql: createBqlVisualizer,
    qom: createQomWidget,
    memory: createMemoryWidget,
    tcg_ir: createTcgIrWidget,
    softmmu: createSoftmmuWidget,
    hvf_kvm: createHvfKvmWidget,
    virtio: createVirtioWidget,
    qtest_dev: createQtestWidget,
    pixel: createPixelWidget,
  };

  function createWidgetByName(name) {
    const fn = WIDGET_FACTORIES[name];
    return fn ? fn() : null;
  }

  /* =========================================================
   * Mermaid Graceful Rendering
   * ======================================================= */
  let mermaidInitialized = false;
  function renderMermaidDiagrams(forceReinit) {
    const wraps = document.querySelectorAll(".mermaid-wrap");
    if (!wraps.length || typeof window.mermaid === "undefined") return;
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
        const id = `mmd-svg-${Date.now()}-${i}`;
        window.mermaid.render(id, src.textContent).then((res) => {
          div.innerHTML = res.svg;
          wrap.classList.add("rendered");
        }).catch(() => {});
      });
    } catch {}
  }

  /* =========================================================
   * Subnav & Sidebar
   * ======================================================= */
  function renderSubnav(lec, activeKind, showModeSwitch) {
    const p = getLectureStats(lec);
    const n = lec.number;
    const lecMode = state.lectureViewMode;
    return `
      <div class="subnav-bar">
        <div class="subnav-tabs">
          <a class="tab-pill ${activeKind === "lecture" ? "active" : ""}" href="#lecture-${n}">📽 Lec ${n}</a>
          <a class="tab-pill ${activeKind === "lab" ? "active" : ""}" href="#lab-${n}">🧪 Lab ${n} (${p.labDone}/${p.labTotal})</a>
          <a class="tab-pill ${activeKind === "checkpoints" ? "active" : ""}" href="#checkpoints-${n}">✅ Checkpoints (${p.cpDone}/${p.cpTotal})</a>
          <a class="tab-pill ${activeKind === "notes" ? "active" : ""}" href="#notes-${n}">📝 Notes</a>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          ${showModeSwitch ? `<div class="mode-switch" role="tablist" aria-label="Lecture view mode">
            <button type="button" class="mode-btn ${lecMode === "slides" ? "active" : ""}" data-set-mode="slides">📽 Slides</button>
            <button type="button" class="mode-btn ${lecMode === "notes" ? "active" : ""}" data-set-mode="notes">📄 Notes</button>
          </div>` : ""}
          <a class="btn btn-sm" href="#syllabus">← Syllabus</a>
        </div>
      </div>`;
  }

  function renderSidebarLectures(route) {
    const list = document.getElementById("lectures-nav");
    if (!list || !DATA) return;
    list.innerHTML = (DATA.syllabus || []).map((s) => {
      const lec = getLecture(s.number);
      const activeLec = route.lecNum === s.number;
      const stats = lec ? getLectureStats(lec) : null;
      const pill = stats ? `${stats.pct}%` : "Soon";
      return `
        <div class="lec-nav-group">
          <a class="nav-item ${activeLec && route.view === "lecture" ? "active" : ""} ${!lec ? "locked" : ""}" href="${lec ? `#lecture-${s.number}` : "#syllabus"}" title="${escapeHtml(s.title)}">
            <span class="nav-item-left">
              <span class="nav-item-text">Lec ${s.number}: ${escapeHtml(s.title.replace(/^Lecture \d+:\s*/, ""))}</span>
            </span>
            <span class="nav-pill">${pill}</span>
          </a>
          ${lec && activeLec ? `
            <div class="lec-sub-nav">
              <a class="lec-sub-link ${route.view === "lecture" ? "active" : ""}" href="#lecture-${s.number}"><span>📽 Slides / Notes</span><span>${lec.slides.length}p</span></a>
              <a class="lec-sub-link ${route.view === "lab" ? "active" : ""}" href="#lab-${s.number}"><span>🧪 Lab ${s.number}</span><span>${stats.labDone}/${stats.labTotal}</span></a>
              <a class="lec-sub-link ${route.view === "checkpoints" ? "active" : ""}" href="#checkpoints-${s.number}"><span>✅ Checkpoints</span><span>${stats.cpDone}/${stats.cpTotal}</span></a>
              <a class="lec-sub-link ${route.view === "notes" ? "active" : ""}" href="#notes-${s.number}"><span>📝 Notes</span></a>
            </div>` : ""}
        </div>`;
    }).join("");
  }

  function bindModeSwitch(container, tocPanel, lec) {
    container.querySelectorAll("[data-set-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = btn.getAttribute("data-set-mode");
        if (nextMode === state.lectureViewMode) return;
        state.lectureViewMode = nextMode;
        if (nextMode !== "slides") document.body.classList.remove("theater-mode");
        saveState();
        updateSidebarProgress();
        renderLecture(container, tocPanel, lec);
      });
    });
  }

  /* =========================================================
   * Views
   * ======================================================= */
  function renderSyllabus(container, tocPanel) {
    tocPanel.style.display = "none";
    document.body.classList.remove("theater-mode");
    const p = getCourseStats();
    const cap = DATA.capstone;
    const allMet = cap && cap.prereqMetCount >= cap.prereqs.length;

    const envHtml = DATA.environment.map((e) => `
      <div class="env-item"><div class="env-label">${escapeHtml(e.label)}</div><div class="env-value">${escapeHtml(e.value)}</div></div>`).join("");

    const syllabusHtml = DATA.syllabus.map((s) => {
      const lec = getLecture(s.number);
      const ls = lec ? getLectureStats(lec) : null;
      return `
        <div class="lec-card ${lec ? "published" : "planned"}">
          <div class="lec-card-top">
            <span class="lec-num">LECTURE ${s.number}</span>
            <span class="status-badge ${lec ? "pub" : "plan"}">${lec ? `${lec.slides.length} slides · ${ls.pct}%` : "Planned"}</span>
          </div>
          <h3>${escapeHtml(s.title)}</h3>
          <p>${escapeHtml(s.summary)}</p>
          <div class="anchor-tags">${s.anchors.map((a) => `<span class="anchor-tag">${escapeHtml(a)}</span>`).join("")}</div>
          <div class="lec-card-actions">
            ${lec ? `<a class="btn btn-sm btn-primary" href="#lecture-${s.number}">📽 Slides</a><a class="btn btn-sm" href="#lab-${s.number}">Lab ${s.number}</a><a class="btn btn-sm" href="#checkpoints-${s.number}">Self-Test</a>` : ""}
          </div>
        </div>`;
    }).join("");

    const capCardHtml = cap ? `
      <div class="section-heading">
        <h2>Capstone Case Study ${allMet ? "(Unlocked ✓)" : `(Prereq ${cap.prereqMetCount}/${cap.prereqs.length})`}</h2>
        <span>Prerequisites met: ${cap.prereqMetCount} / ${cap.prereqs.length} lectures</span>
      </div>
      <div class="capstone-card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
          <div>
            <div class="hero-eyebrow" style="color:${allMet ? "var(--success)" : "var(--amber)"};margin-bottom:4px;">CAPSTONE · ${allMet ? "ALL PREREQUISITES MET" : "PREREQUISITE-GATED"}</div>
            <h3 style="margin:0 0 6px;font-size:18px;">${escapeHtml(cap.title)}</h3>
          </div>
          <span class="kv-chip ${allMet ? "ok" : "warn"}">${allMet ? "🎧 Unlocked" : "🔒 Recommended after Lec 1–7"}</span>
        </div>
        <p style="margin:0 0 8px;font-size:13.5px;color:var(--text-muted);">Combines Cuttlefish (<code>crosvm</code> / QEMU) + <code>virtio-bt</code> + <code>RootCanal</code> + <code>Bumble</code> + QEMU TCG Cortex-M / Renode, tying together QOM, MMIO, TCG, HVF/KVM, and VirtIO.</p>
        <div class="prereq-pills">${cap.prereqs.map((n) => {
          const met = !!getLecture(n);
          return `<span class="prereq-pill ${met ? "met" : ""}">${met ? "✓" : "○"} Lec ${n}</span>`;
        }).join("")}</div>
        <a class="btn btn-sm btn-primary" href="#capstone">${allMet ? "Open Capstone Case Study →" : "View Prerequisites Map →"}</a>
      </div>` : "";

    const refsHtml = DATA.references.map((r) => `
      <div class="ref-card">
        <div class="ref-kind">${escapeHtml(r.kind)}</div><h4>${escapeHtml(r.name)}</h4><p>${escapeHtml(r.desc)}</p>
        ${r.links && r.links.length ? `<div class="ref-links">${r.links.map((l) => `<a class="btn btn-sm" href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer">↗ ${escapeHtml(l.label)}</a>`).join("")}</div>` : ""}
      </div>`).join("");

    container.innerHTML = `
      <section class="hero-card">
        <div class="hero-eyebrow">${escapeHtml(DATA.courseCode)} · Complete 8-Lecture + Capstone Portal · Built ${escapeHtml(DATA.generatedAt)}</div>
        <h1>${escapeHtml(DATA.courseTitle)}</h1>
        <p class="hero-desc">${escapeHtml(DATA.subtitle)}. All <strong>8 lectures</strong> default to <strong>Slides mode</strong> with interactive widgets, speaker notes, verified labs, and a 1-click toggle to full Notes.</p>
        <div class="hero-actions">
          <a class="btn btn-primary" href="#lecture-1">📽 Start Lecture 1 Slides →</a>
          <a class="btn btn-teal" href="#lab-1">Open Lab 1 Workbench</a>
          <a class="btn" href="#capstone">🎧 Open Capstone</a>
        </div>
        <div class="progress-track" style="height:10px;"><div class="progress-fill" style="width:${p.pct}%;"></div></div>
        <div class="stat-row">
          <div class="stat-box"><div class="stat-val">${p.pct}%</div><div class="stat-lbl">Course Progress (${p.done}/${p.total})</div></div>
          <div class="stat-box"><div class="stat-val">${p.slideTotal}</div><div class="stat-lbl">Total Slides (8 Decks)</div></div>
          <div class="stat-box"><div class="stat-val">${p.labDone} / ${p.labTotal}</div><div class="stat-lbl">Hands-on Labs Done</div></div>
          <div class="stat-box"><div class="stat-val">${p.cpDone} / ${p.cpTotal}</div><div class="stat-lbl">Checkpoints Mastered</div></div>
        </div>
      </section>
      <div class="section-heading"><h2>Local Lab Environment (Verified)</h2><span>Apple Silicon · Zero rebuild needed</span></div>
      <div class="env-grid">${envHtml}</div>
      <div class="section-heading"><h2>8-Lecture Course Schedule</h2><span>11 interactive widgets across Lectures 1–8 + Capstone</span></div>
      <div class="syllabus-grid">${syllabusHtml}</div>
      ${capCardHtml}
      <div class="section-heading"><h2>Reference University Courses & Papers</h2><span>Foundations + systems engineering</span></div>
      <div class="ref-grid">${refsHtml}</div>`;
  }

  let tocObserver = null;
  function setupTocSpy(tocPanel, tocItems) {
    if (tocObserver) { tocObserver.disconnect(); tocObserver = null; }
    if (!tocItems || !tocItems.length) { tocPanel.style.display = "none"; return; }
    tocPanel.style.display = "";
    tocPanel.innerHTML = `<div class="toc-title">On This Page</div><ul class="toc-list">${tocItems.map((t) => `<li><a class="toc-link lvl-${t.level}" href="#${t.id}" data-toc-id="${t.id}">${escapeHtml(t.text)}</a></li>`).join("")}</ul>`;
    tocPanel.querySelectorAll(".toc-link").forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault();
      const target = document.getElementById(a.getAttribute("data-toc-id"));
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    }));
    const headings = tocItems.map((t) => document.getElementById(t.id)).filter(Boolean);
    if (!headings.length || typeof IntersectionObserver === "undefined") return;
    tocObserver = new IntersectionObserver((entries) => {
      const visible = entries.filter((en) => en.isIntersecting);
      if (!visible.length) return;
      const topId = visible[0].target.id;
      tocPanel.querySelectorAll(".toc-link").forEach((el) => el.classList.toggle("active", el.getAttribute("data-toc-id") === topId));
    }, { rootMargin: "-10% 0px -75% 0px", threshold: 0 });
    headings.forEach((h) => tocObserver.observe(h));
  }

  function injectNotesWidgets(articleEl, lecNum) {
    const headings = Array.from(articleEl.querySelectorAll("h2, h3"));
    const findHeading = (substr) => headings.find((h) => (h.getAttribute("data-heading-raw") || h.textContent).includes(substr));
    const map = {
      1: [["1.4", "eco"], ["2.2", "phase"], ["3.3", "bql"]],
      2: [["2.1", "qom"]],
      3: [["3.", "memory"]],
      4: [["2.2", "tcg_ir"]],
      5: [["2.", "softmmu"]],
      6: [["3.", "hvf_kvm"]],
      7: [["2.1", "virtio"]],
      8: [["2.1", "qtest_dev"]],
    };
    (map[lecNum] || []).forEach(([needle, wname]) => {
      const h = findHeading(needle);
      const w = createWidgetByName(wname);
      if (h && w) h.insertAdjacentElement("afterend", w);
    });
  }

  /* =========================================================
   * Slide Deck Mode (Default for All 8 Lectures)
   * ======================================================= */
  let overviewModalOpen = false;
  function closeOverviewModal() {
    overviewModalOpen = false;
    const existing = document.getElementById("overview-backdrop");
    if (existing) existing.remove();
  }

  function openOverviewModal(lec, currentIdx, onPick) {
    closeOverviewModal();
    overviewModalOpen = true;
    const slides = lec.slides || [];
    const bd = document.createElement("div");
    bd.id = "overview-backdrop";
    bd.className = "overview-backdrop";
    bd.innerHTML = `
      <div class="overview-modal" role="dialog" aria-modal="true" aria-label="Slide Overview">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
          <div><div class="widget-tag">SLIDE OVERVIEW</div><h3 style="margin:2px 0 0;font-size:18px;">Lecture ${lec.number} — All ${slides.length} Slides</h3></div>
          <button type="button" class="btn btn-sm" id="ov-close-btn">Close (Esc)</button>
        </div>
        <div class="overview-grid">${slides.map((s, i) => `
          <button type="button" class="ov-card ${i === currentIdx ? "active" : ""}" data-ov-idx="${i}">
            <span class="ov-num">SLIDE ${String(s.index).padStart(2, "0")}${s.widget ? " · Interactive" : ""}</span>
            <span class="ov-sec">${escapeHtml(s.section)}</span>
            <span class="ov-title">${escapeHtml(s.title)}</span>
          </button>`).join("")}</div>
      </div>`;
    document.body.appendChild(bd);
    bd.addEventListener("click", (e) => { if (e.target === bd) closeOverviewModal(); });
    bd.querySelector("#ov-close-btn").addEventListener("click", closeOverviewModal);
    bd.querySelectorAll("[data-ov-idx]").forEach((btn) => btn.addEventListener("click", () => {
      const idx = Number(btn.getAttribute("data-ov-idx"));
      closeOverviewModal();
      onPick(idx);
    }));
  }

  function renderLectureSlides(container, tocPanel, lec) {
    tocPanel.style.display = "none";
    const slides = lec.slides || [];
    if (!slides.length) { renderLectureNotes(container, tocPanel, lec); return; }

    let idx = getSlideIndex(lec.number);
    if (idx < 0 || idx >= slides.length) idx = 0;
    const s = slides[idx];
    const pct = Math.round(((idx + 1) / slides.length) * 100);
    const isTheater = document.body.classList.contains("theater-mode");
    const nextLec = getLecture(lec.number + 1);

    container.innerHTML = `
      ${renderSubnav(lec, "lecture", true)}
      <div class="deck-shell">
        <div class="deck-topbar">
          <div class="deck-meta">
            <span class="deck-counter">LEC ${lec.number} · SLIDE ${String(idx + 1).padStart(2, "0")} / ${String(slides.length).padStart(2, "0")}</span>
            <span class="deck-section-label">${escapeHtml(s.section)}</span>
          </div>
          <div class="deck-tools">
            <button type="button" class="btn btn-sm" id="deck-overview-btn">▦ Overview (G)</button>
            <button type="button" class="btn btn-sm ${state.showSpeakerNotes ? "btn-primary" : ""}" id="deck-notes-btn">📝 Notes (N)</button>
            <button type="button" class="btn btn-sm ${isTheater ? "btn-primary" : ""}" id="deck-theater-btn">${isTheater ? "⤫ Exit Focus (F)" : "⛶ Focus (F)"}</button>
          </div>
        </div>
        <div class="progress-track" style="height:5px;"><div class="progress-fill" style="width:${pct}%;"></div></div>
        <section class="slide-stage ${idx === 0 ? "is-cover" : ""}">
          <div class="article-body" id="slide-body">${s.bodyHtml}</div>
          <div id="slide-widget-slot"></div>
        </section>
        ${s.notesHtml && state.showSpeakerNotes ? `
          <section class="speaker-notes">
            <div class="speaker-notes-head"><span>Speaker Notes</span><button type="button" class="btn btn-sm" id="deck-notes-close">Hide</button></div>
            <div class="article-body">${s.notesHtml}</div>
          </section>` : ""}
        <div class="deck-controls">
          <button type="button" class="btn" id="slide-prev-btn" ${idx === 0 ? "disabled" : ""}>← Prev</button>
          <div class="deck-center">
            <div class="deck-dots">${slides.map((sl, i) => `<button type="button" class="deck-dot ${i === idx ? "active" : ""}" data-dot="${i}" title="Slide ${i + 1}: ${escapeHtml(sl.title)}" aria-label="Jump to slide ${i + 1}"></button>`).join("")}</div>
            <div class="deck-shortcuts">Keys: <code>←</code> / <code>→</code> / <code>Space</code> navigate · <code>G</code> overview · <code>N</code> notes · <code>F</code> focus</div>
          </div>
          ${idx === slides.length - 1
            ? (nextLec ? `<a class="btn btn-primary" href="#lecture-${nextLec.number}">Lec ${nextLec.number} →</a>` : `<a class="btn btn-teal" href="#capstone">Capstone →</a>`)
            : `<button type="button" class="btn btn-primary" id="slide-next-btn">Next →</button>`}
        </div>
      </div>`;

    bindModeSwitch(container, tocPanel, lec);
    if (s.widget) {
      const wSlot = document.getElementById("slide-widget-slot");
      const wEl = createWidgetByName(s.widget);
      if (wSlot && wEl) wSlot.appendChild(wEl);
    }

    const goTo = (nextIdx) => {
      const clamped = Math.max(0, Math.min(slides.length - 1, nextIdx));
      if (clamped === idx) return;
      setSlideIndex(lec.number, clamped);
      renderLectureSlides(container, tocPanel, lec);
      window.scrollTo({ top: 0, behavior: "smooth" });
    };

    document.getElementById("slide-prev-btn").addEventListener("click", () => goTo(idx - 1));
    const nb = document.getElementById("slide-next-btn");
    if (nb) nb.addEventListener("click", () => goTo(idx + 1));
    container.querySelectorAll("[data-dot]").forEach((dot) => dot.addEventListener("click", () => goTo(Number(dot.getAttribute("data-dot")))));
    document.getElementById("deck-overview-btn").addEventListener("click", () => openOverviewModal(lec, idx, goTo));
    document.getElementById("deck-notes-btn").addEventListener("click", () => { state.showSpeakerNotes = !state.showSpeakerNotes; saveState(); renderLectureSlides(container, tocPanel, lec); });
    const closeNotesBtn = document.getElementById("deck-notes-close");
    if (closeNotesBtn) closeNotesBtn.addEventListener("click", () => { state.showSpeakerNotes = false; saveState(); renderLectureSlides(container, tocPanel, lec); });
    document.getElementById("deck-theater-btn").addEventListener("click", () => { document.body.classList.toggle("theater-mode"); renderLectureSlides(container, tocPanel, lec); });

    hydrateSourceChips(container);
    renderMermaidDiagrams(false);
  }

  function renderLectureNotes(container, tocPanel, lec) {
    document.body.classList.remove("theater-mode");
    const nextLec = getLecture(lec.number + 1);
    container.innerHTML = `
      ${renderSubnav(lec, "lecture", true)}
      <article class="article-card"><div class="article-body" id="lecture-article-body">${lec.html}</div></article>
      <div style="display:flex;justify-content:space-between;margin-top:18px;gap:10px;flex-wrap:wrap;">
        <a class="btn" href="#syllabus">← Back to Syllabus</a>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <a class="btn btn-teal" href="#lab-${lec.number}">Lab ${lec.number} Workbench →</a>
          <a class="btn btn-primary" href="${nextLec ? `#lecture-${nextLec.number}` : "#capstone"}">${nextLec ? `Lecture ${nextLec.number} →` : "Open Capstone →"}</a>
        </div>
      </div>`;
    bindModeSwitch(container, tocPanel, lec);
    injectNotesWidgets(document.getElementById("lecture-article-body"), lec.number);
    setupTocSpy(tocPanel, lec.toc);
    hydrateSourceChips(container);
    renderMermaidDiagrams(false);
  }

  function renderLecture(container, tocPanel, lec) {
    if (state.lectureViewMode === "slides" && lec.slides && lec.slides.length) {
      renderLectureSlides(container, tocPanel, lec);
    } else {
      renderLectureNotes(container, tocPanel, lec);
    }
  }

  function renderLab(container, tocPanel, lec) {
    tocPanel.style.display = "none";
    document.body.classList.remove("theater-mode");
    const p = getLectureStats(lec);

    const labCardsHtml = lec.labs.items.map((lab) => {
      const done = !!state.labs[lab.id];
      return `
        <div class="lab-card ${done ? "completed" : ""}" id="card-${lab.id}">
          <div class="check-header">
            <label class="check-label"><input type="checkbox" data-lab-toggle="${lab.id}" ${done ? "checked" : ""}><span>${escapeHtml(lab.title)}</span></label>
            <span class="status-badge ${done ? "pub" : "plan"}">${done ? "Done" : "Pending"}</span>
          </div>
          <div class="article-body" style="font-size:14px;">${lab.html}</div>
        </div>`;
    }).join("");

    const readRowsHtml = lec.readingItems.map((r) => {
      const done = !!state.readings[r.id];
      const link = resolveQemuLink(r.relPath, r.lineStart, r.kind);
      return `
        <div class="reading-row ${done ? "checked" : ""}">
          <div class="reading-main">
            <input type="checkbox" data-read-toggle="${r.id}" ${done ? "checked" : ""}>
            <div style="min-width:0;">
              <div style="font-family:var(--font-mono);font-size:13px;font-weight:700;color:var(--accent);word-break:break-all;">${escapeHtml(r.relPath)}${r.lines ? ` <span style="color:var(--text-subtle);font-weight:500;">(${escapeHtml(r.lines)})</span>` : ""}</div>
              <div class="reading-desc">${r.descHtml}</div>
            </div>
          </div>
          <div class="reading-actions">
            <a class="btn btn-sm" href="${escapeHtml(link.href)}" ${link.target ? `target="${link.target}" rel="noopener noreferrer"` : ""} title="${escapeHtml(link.title)}">↗ ${escapeHtml(link.label)}</a>
            <button type="button" class="btn btn-sm" data-copy-text="${escapeHtml(link.copyText)}">Copy Path</button>
          </div>
        </div>`;
    }).join("");

    container.innerHTML = `
      ${renderSubnav(lec, "lab", false)}
      <section class="hero-card" style="padding:22px 24px;">
        <div class="hero-eyebrow">LAB WORKBENCH · LECTURE ${lec.number}</div>
        <h1 style="font-size:23px;">Hands-on Lab ${lec.number}</h1>
        <p class="hero-desc" style="margin-bottom:10px;">Check off each lab and reading item as you go. Commands support one-click copy and use <code>$QEMU_BIN</code>.</p>
        <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:13px;font-weight:600;color:var(--text-muted);">
          <span>Labs: <strong style="color:var(--teal);">${p.labDone}/${p.labTotal}</strong></span>
          <span>Source reading: <strong style="color:var(--accent);">${p.readDone}/${p.readTotal}</strong></span>
        </div>
      </section>
      ${lec.labs.introHtml ? `<div class="article-body" style="margin-bottom:16px;">${lec.labs.introHtml}</div>` : ""}
      ${labCardsHtml}
      <div class="section-heading">
        <h2>Required Reading Checklist</h2>
        <span>${getActiveLocalQemuRepo() ? "Links jump straight to VS Code" : "Links open upstream QEMU GitLab (set ⚙ Path for VS Code)"}</span>
      </div>
      <div class="reading-list">${readRowsHtml}</div>
      ${lec.theoryRefsHtml ? `<div class="article-card" style="margin-top:20px;padding:18px 22px;"><h3 style="margin-top:0;">Theory & Official References</h3><div class="article-body">${lec.theoryRefsHtml}</div></div>` : ""}`;

    container.querySelectorAll("[data-lab-toggle]").forEach((cb) => cb.addEventListener("change", () => {
      state.labs[cb.getAttribute("data-lab-toggle")] = cb.checked; saveState(); updateSidebarProgress(); renderSidebarLectures(getActiveRoute()); renderLab(container, tocPanel, lec);
    }));
    container.querySelectorAll("[data-read-toggle]").forEach((cb) => cb.addEventListener("change", () => {
      state.readings[cb.getAttribute("data-read-toggle")] = cb.checked; saveState(); updateSidebarProgress(); renderSidebarLectures(getActiveRoute()); renderLab(container, tocPanel, lec);
    }));
    hydrateSourceChips(container);
  }

  function renderCheckpoints(container, tocPanel, lec) {
    tocPanel.style.display = "none";
    document.body.classList.remove("theater-mode");
    const p = getLectureStats(lec);

    const cards = lec.checkpoints.map((cp) => {
      const mastered = !!state.checkpoints[cp.id];
      return `
        <div class="cp-card ${mastered ? "mastered" : ""}" id="cp-${cp.id}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
            <div style="font-size:15.5px;font-weight:700;line-height:1.45;"><span class="cp-code">${escapeHtml(cp.code)}</span>${escapeHtml(cp.shortTitle)}</div>
            <span class="status-badge ${mastered ? "pub" : "plan"}">${mastered ? "Mastered" : "Review"}</span>
          </div>
          ${cp.promptHtml ? `<div class="article-body" style="margin-top:8px;font-size:14px;">${cp.promptHtml}</div>` : ""}
          <div class="cp-actions">
            <button type="button" class="btn btn-sm" data-reveal-cp="${cp.id}">Show Answer</button>
            <button type="button" class="btn btn-sm ${mastered ? "" : "btn-teal"}" data-master-cp="${cp.id}">${mastered ? "Unmark Mastered" : "✓ Mark Mastered"}</button>
          </div>
          <div class="cp-answer article-body" id="ans-${cp.id}">${cp.answerHtml}</div>
        </div>`;
    }).join("");

    container.innerHTML = `
      ${renderSubnav(lec, "checkpoints", false)}
      <section class="hero-card" style="padding:22px 24px;">
        <div class="hero-eyebrow">RECITATION / SELF-TEST · LECTURE ${lec.number}</div>
        <h1 style="font-size:23px;">Checkpoints Self-Test (Q1–Q${lec.checkpoints.length})</h1>
        <p class="hero-desc" style="margin-bottom:10px;">Reason through each question before revealing the reference answer. Mastered: <strong>${p.cpDone} / ${p.cpTotal}</strong>.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" id="cp-expand-all">Expand All Answers</button>
          <button type="button" class="btn btn-sm" id="cp-collapse-all">Collapse All</button>
        </div>
      </section>
      ${cards}`;

    container.querySelectorAll("[data-reveal-cp]").forEach((btn) => btn.addEventListener("click", () => {
      const box = document.getElementById(`ans-${btn.getAttribute("data-reveal-cp")}`);
      if (!box) return;
      const open = box.classList.toggle("open");
      btn.textContent = open ? "Hide Answer" : "Show Answer";
    }));
    container.querySelectorAll("[data-master-cp]").forEach((btn) => btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-master-cp");
      state.checkpoints[id] = !state.checkpoints[id]; saveState(); updateSidebarProgress(); renderSidebarLectures(getActiveRoute()); renderCheckpoints(container, tocPanel, lec);
    }));
    document.getElementById("cp-expand-all").addEventListener("click", () => {
      container.querySelectorAll(".cp-answer").forEach((el) => el.classList.add("open"));
      container.querySelectorAll("[data-reveal-cp]").forEach((btn) => (btn.textContent = "Hide Answer"));
    });
    document.getElementById("cp-collapse-all").addEventListener("click", () => {
      container.querySelectorAll(".cp-answer").forEach((el) => el.classList.remove("open"));
      container.querySelectorAll("[data-reveal-cp]").forEach((btn) => (btn.textContent = "Show Answer"));
    });
    hydrateSourceChips(container);
  }

  function renderNotes(container, tocPanel, lec) {
    tocPanel.style.display = "none";
    document.body.classList.remove("theater-mode");
    const noteKey = `lecture-${lec.number}`;
    const currentText = state.notes[noteKey] || "";
    container.innerHTML = `
      ${renderSubnav(lec, "notes", false)}
      <article class="article-card">
        <div class="hero-eyebrow">LOCAL SCRATCHPAD · LECTURE ${lec.number}</div>
        <h1 style="margin:0 0 8px;font-size:24px;">Lecture ${lec.number} Study Notes</h1>
        <p style="margin:0 0 14px;font-size:13.5px;color:var(--text-muted);">Notes auto-save to browser <code>localStorage</code> (key <code>${STORAGE_KEY}</code>) and export cleanly as Markdown.</p>
        <textarea class="notes-textarea" id="notes-editor" placeholder="Jot down source walkthrough notes, lldb snippets, or follow-up questions...">${escapeHtml(currentText)}</textarea>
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
      timer = setTimeout(() => { state.notes[noteKey] = ta.value; saveState(); status.textContent = `Saved (${ta.value.length} chars)`; }, 220);
    });
    document.getElementById("export-notes-btn").addEventListener("click", () => {
      const p = getLectureStats(lec);
      const md = `# CS 290Q — Lecture ${lec.number} Study Notes\n\n- Progress: ${p.done}/${p.total} (${p.pct}%)\n- Labs: ${p.labDone}/${p.labTotal}\n- Readings: ${p.readDone}/${p.readTotal}\n- Checkpoints: ${p.cpDone}/${p.cpTotal}\n\n---\n\n${ta.value || "(No notes yet)"}\n`;
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = `cs290q-lecture-0${lec.number}-notes.md`; a.click(); URL.revokeObjectURL(url);
      showToast(`Exported cs290q-lecture-0${lec.number}-notes.md`);
    });
    document.getElementById("reset-progress-btn").addEventListener("click", () => {
      if (!confirm("Clear all lab, reading, checkpoint progress and study notes across all 8 lectures?")) return;
      const keepTheme = state.theme, keepRepo = state.localQemuRepo;
      state = structuredClone(DEFAULT_STATE);
      state.theme = keepTheme; state.localQemuRepo = keepRepo;
      saveState(); updateSidebarProgress(); renderSidebarLectures(getActiveRoute()); showToast("All progress reset"); renderNotes(container, tocPanel, lec);
    });
  }

  function renderCapstone(container, tocPanel) {
    tocPanel.style.display = "none";
    document.body.classList.remove("theater-mode");
    const cap = DATA.capstone;
    if (!cap) { container.innerHTML = "<p>Capstone data not found.</p>"; return; }
    const allMet = cap.prereqMetCount >= cap.prereqs.length;
    const unlocked = allMet || state.capstonePreviewUnlocked;
    const prereqPills = cap.prereqs.map((n) => {
      const met = !!getLecture(n);
      return `<span class="prereq-pill ${met ? "met" : ""}">${met ? "✓" : "○"} Lecture ${n}</span>`;
    }).join("");

    container.innerHTML = `
      <div class="subnav-bar">
        <div class="hero-eyebrow" style="margin:0;color:${allMet ? "var(--success)" : "var(--amber)"};">CAPSTONE CASE STUDY · ${allMet ? "UNLOCKED (7/7 PREREQUISITES MET)" : "PREREQUISITES: LECTURES 1–7"}</div>
        <a class="btn btn-sm" href="#syllabus">← Back to Syllabus</a>
      </div>
      <section class="capstone-card" style="margin-bottom:18px;">
        <h1 style="margin:0 0 8px;font-size:24px;">${escapeHtml(cap.title)}</h1>
        <p style="margin:0 0 6px;font-size:14px;color:var(--text-muted);">Synthesizes <strong>QOM & board modeling (Lec 2)</strong>, <strong>MMIO emulation (Lec 3)</strong>, <strong>TCG cross-arch & clock drift (Lec 4–5)</strong>, <strong>HVF/KVM (Lec 6)</strong>, and <strong>VirtIO (<code>virtio-bt</code>) (Lec 7)</strong>.</p>
        <div class="prereq-pills">${prereqPills}</div>
        <div style="font-size:13px;font-weight:600;color:var(--text-muted);">Prerequisites met: <strong>${cap.prereqMetCount} / ${cap.prereqs.length}</strong> ${allMet ? "(All prerequisites satisfied — unlocked!)" : ""}</div>
      </section>
      ${!unlocked ? `
        <div class="gate-lock-panel">
          <div style="font-size:32px;margin-bottom:8px;">🔒</div>
          <h3 style="margin:0 0 6px;">Prerequisites Not Yet Complete (${cap.prereqMetCount} / ${cap.prereqs.length})</h3>
          <button type="button" class="btn" id="unlock-capstone-btn">Preview Capstone Early</button>
        </div>` : `
        <article class="article-card"><div id="cs-widget-slot"></div><div class="article-body">${cap.html}</div></article>`}`;

    const ub = document.getElementById("unlock-capstone-btn");
    if (ub) ub.addEventListener("click", () => { state.capstonePreviewUnlocked = true; saveState(); renderCapstone(container, tocPanel); });
    if (unlocked) {
      const slot = document.getElementById("cs-widget-slot");
      if (slot) slot.appendChild(createPixelWidget());
      hydrateSourceChips(container);
      renderMermaidDiagrams(false);
    }
  }

  /* =========================================================
   * Cross-Course Search (All 8 Lectures + Capstone)
   * ======================================================= */
  function renderSearchPanel(query, container) {
    const q = query.trim().toLowerCase();
    if (!q) return;
    const hits = [];
    (DATA.lectures || []).forEach((lec) => {
      (lec.slides || []).forEach((s, i) => {
        if (`${s.section} ${s.title}`.toLowerCase().includes(q)) {
          hits.push({ kind: `L${lec.number} Slide ${i + 1}`, label: s.title, href: `#lecture-${lec.number}`, lecNum: lec.number, slideIdx: i });
        }
      });
      lec.toc.forEach((t) => {
        if (t.text.toLowerCase().includes(q)) {
          hits.push({ kind: `L${lec.number} Notes`, label: t.text, href: `#lecture-${lec.number}`, lecNum: lec.number, scrollId: t.id });
        }
      });
      lec.readingItems.forEach((r) => {
        if (`${r.relPath} ${r.descHtml}`.toLowerCase().includes(q)) {
          hits.push({ kind: `L${lec.number} Reading`, label: `${r.relPath} ${r.lines}`, href: `#lab-${lec.number}` });
        }
      });
      lec.labs.items.forEach((l) => {
        if (`${l.title} ${l.html}`.toLowerCase().includes(q)) {
          hits.push({ kind: `L${lec.number} Lab`, label: l.title, href: `#lab-${lec.number}` });
        }
      });
      lec.checkpoints.forEach((cp) => {
        if (`${cp.code} ${cp.shortTitle} ${cp.promptHtml}`.toLowerCase().includes(q)) {
          hits.push({ kind: `L${lec.number} ${cp.code}`, label: cp.shortTitle, href: `#checkpoints-${lec.number}` });
        }
      });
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
      ${hits.length ? hits.slice(0, 18).map((h) => {
        const extra = h.slideIdx !== undefined ? `data-jump-lec="${h.lecNum}" data-jump-slide="${h.slideIdx}"` : h.scrollId ? `data-scroll-lec="${h.lecNum}" data-scroll-id="${h.scrollId}"` : "";
        return `<a class="search-hit" href="${h.href}" ${extra}><span class="search-hit-kind">${escapeHtml(h.kind)}</span>${escapeHtml(h.label)}</a>`;
      }).join("") : `<p style="margin:8px 0 0;font-size:13px;color:var(--text-subtle);">No matches. Try: BQL, FlatView, decodetree, EC_DATAABORT, Virtqueue, qtest, RootCanal</p>`}`;
    container.prepend(box);
    box.querySelector("#clear-search-btn").addEventListener("click", () => {
      const inp = document.getElementById("sidebar-search-input"); if (inp) inp.value = ""; box.remove();
    });
    box.querySelectorAll("[data-jump-slide]").forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault();
      const ln = Number(a.getAttribute("data-jump-lec"));
      state.lectureViewMode = "slides"; setSlideIndex(ln, Number(a.getAttribute("data-jump-slide")));
      const inp = document.getElementById("sidebar-search-input"); if (inp) inp.value = "";
      location.hash = `#lecture-${ln}`; renderCurrentRoute();
    }));
    box.querySelectorAll("[data-scroll-id]").forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault();
      const ln = Number(a.getAttribute("data-scroll-lec")), sid = a.getAttribute("data-scroll-id");
      state.lectureViewMode = "notes"; saveState();
      location.hash = `#lecture-${ln}`; renderCurrentRoute();
      setTimeout(() => { const el = document.getElementById(sid); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }, 80);
    }));
  }

  /* =========================================================
   * Dynamic Router & Global Events
   * ======================================================= */
  function getActiveRoute() {
    const raw = (location.hash || "#syllabus").replace(/^#/, "");
    if (raw === "syllabus") return { view: "syllabus", lecNum: null };
    if (raw === "capstone") return { view: "capstone", lecNum: null };
    if (raw === "notes") return { view: "notes", lecNum: 1 };
    const m = raw.match(/^(lecture|lab|checkpoints|notes)-(\d+)$/);
    if (m && getLecture(Number(m[2]))) return { view: m[1], lecNum: Number(m[2]) };
    return { view: "syllabus", lecNum: null };
  }

  function renderCurrentRoute() {
    closeOverviewModal();
    const route = getActiveRoute();
    const container = document.getElementById("page-main");
    const tocPanel = document.getElementById("toc-panel");
    const searchInp = document.getElementById("sidebar-search-input");

    document.querySelectorAll(".sidebar .nav-item[data-route]").forEach((el) => {
      el.classList.toggle("active", el.getAttribute("data-route") === route.view);
    });
    renderSidebarLectures(route);

    if (route.view === "syllabus") renderSyllabus(container, tocPanel);
    else if (route.view === "capstone") renderCapstone(container, tocPanel);
    else {
      const lec = getLecture(route.lecNum);
      if (route.view === "lecture") renderLecture(container, tocPanel, lec);
      else if (route.view === "lab") renderLab(container, tocPanel, lec);
      else if (route.view === "checkpoints") renderCheckpoints(container, tocPanel, lec);
      else if (route.view === "notes") renderNotes(container, tocPanel, lec);
    }

    if (searchInp && searchInp.value.trim()) renderSearchPanel(searchInp.value, container);
    hydrateSourceChips(container);
    updateSidebarProgress();
    window.scrollTo({ top: 0, behavior: "auto" });
    document.querySelector(".sidebar").classList.remove("open");
    document.querySelector(".sidebar-backdrop").classList.remove("open");
  }

  function handleSlideKeydown(e) {
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (document.activeElement && document.activeElement.isContentEditable)) return;
    if (e.key === "Escape") {
      if (overviewModalOpen) { closeOverviewModal(); return; }
      if (document.body.classList.contains("theater-mode")) { document.body.classList.remove("theater-mode"); renderCurrentRoute(); return; }
    }
    const route = getActiveRoute();
    if (route.view !== "lecture" || state.lectureViewMode !== "slides") return;
    const lec = getLecture(route.lecNum);
    if (!lec || !lec.slides || !lec.slides.length) return;
    const container = document.getElementById("page-main"), tocPanel = document.getElementById("toc-panel");
    const cur = getSlideIndex(lec.number);

    if (e.key === "ArrowRight" || e.key === " ") {
      e.preventDefault();
      if (cur < lec.slides.length - 1) { setSlideIndex(lec.number, cur + 1); renderLectureSlides(container, tocPanel, lec); }
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (cur > 0) { setSlideIndex(lec.number, cur - 1); renderLectureSlides(container, tocPanel, lec); }
    } else if (e.key === "g" || e.key === "G") {
      e.preventDefault();
      if (overviewModalOpen) closeOverviewModal();
      else openOverviewModal(lec, cur, (nextIdx) => { setSlideIndex(lec.number, nextIdx); renderLectureSlides(container, tocPanel, lec); });
    } else if (e.key === "n" || e.key === "N") {
      e.preventDefault(); state.showSpeakerNotes = !state.showSpeakerNotes; saveState(); renderLectureSlides(container, tocPanel, lec);
    } else if (e.key === "f" || e.key === "F") {
      e.preventDefault(); document.body.classList.toggle("theater-mode"); renderLectureSlides(container, tocPanel, lec);
    }
  }

  function bindGlobalEvents() {
    document.addEventListener("click", (e) => {
      const copyCodeBtn = e.target.closest("[data-copy-code]");
      if (copyCodeBtn) {
        const codeEl = copyCodeBtn.closest(".code-block")?.querySelector("pre code");
        if (codeEl) {
          copyText(codeEl.textContent, "Command / code copied");
          const old = copyCodeBtn.textContent; copyCodeBtn.textContent = "Copied ✓";
          setTimeout(() => (copyCodeBtn.textContent = old), 1300);
        }
        return;
      }
      const copyTextBtn = e.target.closest("[data-copy-text]");
      if (copyTextBtn) {
        const txt = copyTextBtn.getAttribute("data-copy-text");
        if (txt) copyText(txt, `Copied path: ${txt}`);
      }
    });
    document.addEventListener("keydown", handleSlideKeydown);
    document.getElementById("theme-toggle")?.addEventListener("click", () => applyTheme(state.theme === "dark" ? "light" : "dark"));
    document.getElementById("repo-path-btn")?.addEventListener("click", () => {
      const entered = prompt("Optional: Enter your local QEMU repo path to open source links in VS Code.\nLeave empty to use upstream QEMU GitLab URLs.\n(Saved strictly in your browser localStorage.)", getActiveLocalQemuRepo());
      if (entered === null) return;
      state.localQemuRepo = entered.trim().replace(/\/+$/, ""); saveState();
      showToast(state.localQemuRepo ? "Source links now open in local VS Code" : "Source links reset to upstream QEMU GitLab");
      renderCurrentRoute();
    });
    const searchInp = document.getElementById("sidebar-search-input");
    if (searchInp) {
      let sTimer = null;
      searchInp.addEventListener("input", () => { clearTimeout(sTimer); sTimer = setTimeout(() => renderCurrentRoute(), 180); });
    }
    const menuBtn = document.getElementById("mobile-menu-btn"), backdrop = document.getElementById("sidebar-backdrop");
    if (menuBtn && backdrop) {
      menuBtn.addEventListener("click", () => { document.querySelector(".sidebar").classList.toggle("open"); backdrop.classList.toggle("open"); });
      backdrop.addEventListener("click", () => { document.querySelector(".sidebar").classList.remove("open"); backdrop.classList.remove("open"); });
    }
    window.addEventListener("hashchange", renderCurrentRoute);
  }

  function init() {
    if (!DATA) {
      document.getElementById("page-main").innerHTML = "<p>Failed to load <code>web/course-data.js</code>. Please run <code>python3 build_site.py</code>.</p>";
      return;
    }
    bindGlobalEvents();
    applyTheme(state.theme);
    renderCurrentRoute();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
