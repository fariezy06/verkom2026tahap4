const MONTHS = [
  { key: "oktober", label: "Oktober" },
  { key: "november", label: "November" },
  { key: "desember", label: "Desember" }
];

const STORAGE_STATE_KEY = "verkom_pkh_state_v1";
const STORAGE_GAS_KEY = "verkom_pkh_gas_url";
const DEFAULT_GAS_URL = "https://script.google.com/macros/s/AKfycbz9-vanQKVzhWqpRBTsKB-gFEgETEdu59J0NJlDcH83LIoTvwVGgQ8rGaW_QGow8j2K/exec";

let kpmList = [];
let statusMap = {}; // { [nik]: { deceased: bool, deceasedNote: string, files: { oktober: {...}, november: {...}, desember: {...} } } }
let backendMode = "localStorage"; // "localApi" | "gas" | "localStorage"
let gasUrl = localStorage.getItem(STORAGE_GAS_KEY) || DEFAULT_GAS_URL;
let pendingDeceasedNik = null;

const el = (id) => document.getElementById(id);

function showToast(msg) {
  const t = el("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => t.classList.add("hidden"), 3200);
}

function getRecordState(nik) {
  if (!statusMap[nik]) {
    statusMap[nik] = { deceased: false, deceasedNote: "", files: {} };
  }
  return statusMap[nik];
}

function saveLocalState() {
  localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(statusMap));
}

async function detectBackendAndLoadState() {
  const badge = el("connBadge");
  if (gasUrl) {
    try {
      const res = await fetch(`${gasUrl}?action=status`);
      if (res.ok) {
        const data = await res.json();
        statusMap = data.status || {};
        backendMode = "gas";
        badge.textContent = "Terhubung: Google Drive";
        badge.className = "conn-badge online";
        return;
      }
    } catch (_) {
      // fallback below
    }
  }

  try {
    const res = await fetch("/api/status");
    if (res.ok) {
      const data = await res.json();
      statusMap = data.status || {};
      backendMode = "localApi";
      badge.textContent = "Terhubung: Server Lokal";
      badge.className = "conn-badge online";
      return;
    }
  } catch (_) {
    // fallback to browser storage
  }

  backendMode = "localStorage";
  try {
    statusMap = JSON.parse(localStorage.getItem(STORAGE_STATE_KEY) || "{}");
  } catch (_) {
    statusMap = {};
  }
  badge.textContent = "Mode Pratinjau (Simpan di Browser)";
  badge.className = "conn-badge demo";
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function uploadFileToBackend(kpm, monthKey, file) {
  const base64 = await fileToBase64(file);
  const payload = {
    action: "upload",
    nik: kpm.nik,
    kk: kpm.kk,
    nama: kpm.nama,
    month: monthKey,
    filename: file.name,
    mimeType: file.type || "application/octet-stream",
    size: file.size,
    dataBase64: base64
  };

  if (backendMode === "localApi") {
    const res = await fetch("/api/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error("Gagal mengunggah ke server lokal");
    return await res.json();
  }

  if (backendMode === "gas") {
    const res = await fetch(gasUrl, {
      method: "POST",
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error("Gagal mengunggah ke Google Drive");
    return await res.json();
  }

  // localStorage fallback (metadata only so browser quota stays safe)
  return {
    ok: true,
    fileInfo: {
      filename: file.name,
      size: file.size,
      uploadedAt: new Date().toISOString()
    }
  };
}

async function toggleDeceasedBackend(kpm, deceased, note) {
  const payload = {
    action: "setDeceased",
    nik: kpm.nik,
    nama: kpm.nama,
    deceased,
    note
  };

  if (backendMode === "localApi") {
    const res = await fetch("/api/deceased", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error("Gagal menyimpan status meninggal");
    return await res.json();
  }

  if (backendMode === "gas") {
    const res = await fetch(gasUrl, {
      method: "POST",
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error("Gagal menyimpan status ke Google Drive");
    return await res.json();
  }

  return { ok: true };
}

function componentBadgesHtml(komponen) {
  return komponen
    .map((k) => {
      const cls =
        k === "LANSIA"
          ? "badge-lansia"
          : k === "AUD"
          ? "badge-aud"
          : "badge-disabilitas";
      return `<span class="badge ${cls}">${k}</span>`;
    })
    .join("");
}

function formatBytes(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function renderSearchResults(matches, query) {
  const container = el("kpmResults");
  const summary = el("searchSummary");

  if (!query) {
    summary.classList.add("hidden");
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🔍</div>
        <p>Ketik <strong>No. KK</strong> atau <strong>NIK</strong> di atas untuk mulai mengirim berkas atau menandai status KPM.</p>
      </div>`;
    return;
  }

  if (matches.length === 0) {
    summary.classList.add("hidden");
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">😕</div>
        <p>Data dengan KK / NIK / Nama <strong>"${escapeHtml(query)}"</strong> tidak ditemukan di daftar BNBA VERKOM.</p>
      </div>`;
    return;
  }

  const uniqueKks = new Set(matches.map((m) => m.kk));
  summary.classList.remove("hidden");
  if (uniqueKks.size === 1 && matches.length > 1) {
    summary.textContent = `Ditemukan ${matches.length} anggota dalam KK ${matches[0].kk} yang perlu verifikasi komitmen.`;
  } else {
    summary.textContent = `Menampilkan ${matches.length} data KPM sesuai pencarian.`;
  }

  container.innerHTML = matches.map((kpm) => renderKpmCard(kpm)).join("");
  bindKpmCardEvents(matches);
}

function renderKpmCard(kpm) {
  const st = getRecordState(kpm.nik);
  const isDead = Boolean(st.deceased);

  const monthsHtml = MONTHS.map((m) => {
    const file = st.files?.[m.key];
    const uploaded = Boolean(file);
    const pillClass = isDead ? "dead" : uploaded ? "ok" : "pending";
    const pillText = isDead ? "Bebas" : uploaded ? "Sudah Kirim" : "Belum Kirim";
    const fileText = isDead
      ? "Tidak wajib upload (Meninggal)"
      : uploaded
      ? `${escapeHtml(file.filename)} (${formatBytes(file.size)})`
      : "Belum ada berkas";

    return `
      <div class="month-box ${uploaded ? "uploaded" : ""} ${isDead ? "disabled" : ""}">
        <div class="month-top">
          <span class="month-title">${m.label}</span>
          <span class="status-pill ${pillClass}">${pillText}</span>
        </div>
        <div class="file-info">${fileText}</div>
        <label class="upload-label">
          <span>${uploaded ? "🔄 Ganti Berkas" : "📤 Pilih / Foto Berkas"}</span>
          <input type="file" accept="image/*,.pdf" data-nik="${kpm.nik}" data-month="${m.key}" ${isDead ? "disabled" : ""} />
        </label>
      </div>`;
  }).join("");

  return `
    <article class="kpm-card ${isDead ? "is-deceased" : ""}" data-nik-card="${kpm.nik}">
      <div class="kpm-header">
        <div>
          <h3 class="kpm-name">${escapeHtml(kpm.nama)}</h3>
          <div class="kpm-meta">
            NIK: <strong>${escapeHtml(kpm.nik)}</strong> • KK: <strong>${escapeHtml(kpm.kk)}</strong> • Usia: ${escapeHtml(String(kpm.usia))} th
          </div>
          <div class="kpm-meta">
            Kelompok: <strong>${escapeHtml(kpm.kelompok || "-")}</strong> • ${escapeHtml(kpm.desa)} — ${escapeHtml(kpm.dusun)} (RT ${escapeHtml(kpm.rt)} / RW ${escapeHtml(kpm.rw)})
          </div>
          <div class="badges">
            ${componentBadgesHtml(kpm.komponen)}
            ${isDead ? `<span class="badge badge-dead">Meninggal${st.deceasedNote ? `: ${escapeHtml(st.deceasedNote)}` : ""}</span>` : ""}
          </div>
        </div>
        <div>
          <button
            type="button"
            class="btn btn-sm ${isDead ? "btn-ghost" : "btn-danger"}"
            data-toggle-deceased="${kpm.nik}"
          >
            ${isDead ? "↩️ Batalkan Status Meninggal" : "🕊️ Tandai Meninggal"}
          </button>
        </div>
      </div>
      <div class="months-grid">${monthsHtml}</div>
    </article>`;
}

function bindKpmCardEvents(matches) {
  const byNik = Object.fromEntries(matches.map((m) => [m.nik, m]));

  document.querySelectorAll('input[type="file"][data-nik]').forEach((input) => {
    input.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const nik = e.target.dataset.nik;
      const month = e.target.dataset.month;
      const kpm = byNik[nik];
      if (!kpm) return;

      const labelSpan = e.target.parentElement.querySelector("span");
      const oldText = labelSpan.textContent;
      labelSpan.textContent = "⏳ Mengunggah...";

      try {
        const res = await uploadFileToBackend(kpm, month, file);
        const st = getRecordState(nik);
        st.files[month] = res.fileInfo || {
          filename: file.name,
          size: file.size,
          uploadedAt: new Date().toISOString()
        };
        saveLocalState();
        showToast(`Berkas ${month} untuk ${kpm.nama} berhasil disimpan.`);
        runCurrentSearch();
        renderMonitor();
      } catch (err) {
        labelSpan.textContent = oldText;
        showToast(err.message || "Gagal mengunggah berkas.");
      }
    });
  });

  document.querySelectorAll("[data-toggle-deceased]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nik = btn.dataset.toggleDeceased;
      const kpm = byNik[nik];
      const st = getRecordState(nik);
      if (st.deceased) {
        try {
          await toggleDeceasedBackend(kpm, false, "");
          st.deceased = false;
          st.deceasedNote = "";
          saveLocalState();
          showToast(`Status meninggal untuk ${kpm.nama} dibatalkan.`);
          runCurrentSearch();
          renderMonitor();
        } catch (err) {
          showToast(err.message);
        }
      } else {
        pendingDeceasedNik = nik;
        el("deceasedModalTitle").textContent = `Tandai Meninggal: ${kpm.nama}`;
        el("deceasedModalDesc").textContent = `NIK ${kpm.nik} akan ditandai meninggal sehingga tidak wajib mengunggah berkas verifikasi komitmen.`;
        el("deceasedNote").value = "";
        el("deceasedModal").classList.remove("hidden");
      }
    });
  });
}

function runCurrentSearch() {
  const q = el("searchInput").value.trim();
  if (!q) {
    renderSearchResults([], "");
    return;
  }
  const qLower = q.toLowerCase();
  const exactKk = kpmList.filter((k) => k.kk === q);
  if (exactKk.length > 0) {
    renderSearchResults(exactKk, q);
    return;
  }
  const matches = kpmList.filter(
    (k) =>
      k.nik.includes(q) ||
      k.kk.includes(q) ||
      k.nama.toLowerCase().includes(qLower)
  );
  renderSearchResults(matches, q);
}

function getKpmCompletionStatus(nik) {
  const st = getRecordState(nik);
  if (st.deceased) return "meninggal";
  const count = MONTHS.filter((m) => Boolean(st.files?.[m.key])).length;
  if (count === 3) return "lengkap";
  if (count === 0) return "belum_sama_sekali";
  return "sebagian";
}

function populateFilters() {
  const kelompoks = [...new Set(kpmList.map((k) => k.kelompok).filter(Boolean))].sort();
  const kelSelect = el("filterKelompok");
  kelompoks.forEach((kel) => {
    const opt = document.createElement("option");
    opt.value = kel;
    opt.textContent = kel;
    kelSelect.appendChild(opt);
  });
}

function getFilteredMonitorList() {
  const kelompok = el("filterKelompok").value;
  const komp = el("filterKomponen").value;
  const status = el("filterStatus").value;
  const text = el("filterText").value.trim().toLowerCase();

  return kpmList.filter((k) => {
    if (kelompok && k.kelompok !== kelompok) return false;
    if (komp && !k.komponen.includes(komp)) return false;
    if (status && getKpmCompletionStatus(k.nik) !== status) return false;
    if (
      text &&
      !k.nama.toLowerCase().includes(text) &&
      !k.nik.includes(text) &&
      !k.kk.includes(text) &&
      !(k.kelompok || "").toLowerCase().includes(text)
    ) {
      return false;
    }
    return true;
  });
}

function renderMonitor() {
  let complete = 0;
  let pending = 0;
  let deceased = 0;

  kpmList.forEach((k) => {
    const st = getKpmCompletionStatus(k.nik);
    if (st === "meninggal") deceased++;
    else if (st === "lengkap") complete++;
    else pending++;
  });

  el("statTotal").textContent = kpmList.length;
  el("statComplete").textContent = complete;
  el("statPending").textContent = pending;
  el("statDeceased").textContent = deceased;

  const filtered = getFilteredMonitorList();
  el("tableCount").textContent = `Menampilkan ${filtered.length} dari ${kpmList.length} data`;

  const tbody = el("monitorTbody");
  tbody.innerHTML = filtered
    .map((k, idx) => {
      const st = getRecordState(k.nik);
      const isDead = Boolean(st.deceased);

      const monthCell = (mKey) => {
        if (isDead) return `<td class="cell-center icon-dead" title="Meninggal">—</td>`;
        if (st.files?.[mKey]) return `<td class="cell-center icon-ok" title="Sudah kirim">✓</td>`;
        return `<td class="cell-center icon-no" title="Belum kirim">✕</td>`;
      };

      return `
        <tr>
          <td>${idx + 1}</td>
          <td>
            <strong>${escapeHtml(k.nama)}</strong><br/>
            <small>NIK: ${escapeHtml(k.nik)}<br/>KK: ${escapeHtml(k.kk)}</small>
          </td>
          <td>${componentBadgesHtml(k.komponen)} ${isDead ? '<span class="badge badge-dead">Meninggal</span>' : ""}</td>
          <td><small><strong>${escapeHtml(k.kelompok || "-")}</strong><br/>${escapeHtml(k.desa)} • ${escapeHtml(k.dusun)} RT ${escapeHtml(k.rt)}/${escapeHtml(k.rw)}</small></td>
          ${monthCell("oktober")}
          ${monthCell("november")}
          ${monthCell("desember")}
          <td>
            <button type="button" class="btn btn-sm btn-ghost" data-open-nik="${k.nik}">Buka</button>
          </td>
        </tr>`;
    })
    .join("");

  tbody.querySelectorAll("[data-open-nik]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nik = btn.dataset.openNik;
      switchTab("upload");
      el("searchInput").value = nik;
      runCurrentSearch();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  });
}

function exportCsv() {
  const rows = [
    [
      "no_kk",
      "nik",
      "nama",
      "komponen",
      "kelompok",
      "desa",
      "dusun",
      "rt",
      "rw",
      "status_meninggal",
      "catatan_meninggal",
      "file_oktober",
      "file_november",
      "file_desember"
    ]
  ];

  getFilteredMonitorList().forEach((k) => {
    const st = getRecordState(k.nik);
    rows.push([
      `="${k.kk}"`,
      `="${k.nik}"`,
      k.nama,
      k.komponen.join(", "),
      k.kelompok || "",
      k.desa,
      k.dusun,
      k.rt,
      k.rw,
      st.deceased ? "MENINGGAL" : "AKTIF",
      st.deceasedNote || "",
      st.files?.oktober?.filename || "",
      st.files?.november?.filename || "",
      st.files?.desember?.filename || ""
    ]);
  });

  const csv = rows
    .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
    .join("\r\n");

  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `rekap_verkom_pkh_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}

function exportPdf() {
  const filtered = getFilteredMonitorList();
  const kelompok = el("filterKelompok").value || "Semua Kelompok";
  const komp = el("filterKomponen").value || "Semua Komponen";
  const statusSelect = el("filterStatus");
  const statusLabel = statusSelect.options[statusSelect.selectedIndex]?.text || "Semua Status";

  let complete = 0;
  let pending = 0;
  let deceased = 0;
  filtered.forEach((k) => {
    const st = getKpmCompletionStatus(k.nik);
    if (st === "meninggal") deceased++;
    else if (st === "lengkap") complete++;
    else pending++;
  });

  const nowStr = new Date().toLocaleString("id-ID", {
    dateStyle: "long",
    timeStyle: "short"
  });

  el("printHeader").innerHTML = `
    <h2>REKAP PENGUMPULAN BERKAS VERKOM PKH UMBULSARI</h2>
    <p><strong>Filter:</strong> Kelompok: ${escapeHtml(kelompok)} • Komponen: ${escapeHtml(komp)} • Status: ${escapeHtml(statusLabel)}</p>
    <p><strong>Ringkasan (${filtered.length} KPM):</strong> Lengkap 3 Bulan: ${complete} • Belum Lengkap/Kirim: ${pending} • Meninggal: ${deceased} • Dicetak: ${escapeHtml(nowStr)}</p>
  `;

  window.print();
}

function switchTab(tabName) {
  document.querySelectorAll(".tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabName}`);
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function init() {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  el("searchForm").addEventListener("submit", (e) => {
    e.preventDefault();
    runCurrentSearch();
  });

  el("btnClearSearch").addEventListener("click", () => {
    el("searchInput").value = "";
    runCurrentSearch();
  });

  ["filterKelompok", "filterKomponen", "filterStatus"].forEach((id) => {
    el(id).addEventListener("change", renderMonitor);
  });
  el("filterText").addEventListener("input", renderMonitor);
  el("btnExportCsv").addEventListener("click", exportCsv);
  el("btnExportPdf").addEventListener("click", exportPdf);

  // Settings Modal
  el("btnSettings").addEventListener("click", () => {
    el("gasUrlInput").value = gasUrl;
    el("settingsModal").classList.remove("hidden");
  });
  el("closeSettings").addEventListener("click", () => el("settingsModal").classList.add("hidden"));
  el("saveGasUrl").addEventListener("click", async () => {
    gasUrl = el("gasUrlInput").value.trim();
    localStorage.setItem(STORAGE_GAS_KEY, gasUrl);
    el("settingsModal").classList.add("hidden");
    await detectBackendAndLoadState();
    runCurrentSearch();
    renderMonitor();
    showToast("Koneksi diperbarui.");
  });
  el("resetGasUrl").addEventListener("click", async () => {
    gasUrl = DEFAULT_GAS_URL;
    localStorage.removeItem(STORAGE_GAS_KEY);
    el("gasUrlInput").value = DEFAULT_GAS_URL;
    el("settingsModal").classList.add("hidden");
    await detectBackendAndLoadState();
    runCurrentSearch();
    renderMonitor();
  });

  // Deceased Modal
  const closeDeceasedModal = () => {
    pendingDeceasedNik = null;
    el("deceasedModal").classList.add("hidden");
  };
  el("closeDeceased").addEventListener("click", closeDeceasedModal);
  el("cancelDeceased").addEventListener("click", closeDeceasedModal);
  el("confirmDeceased").addEventListener("click", async () => {
    if (!pendingDeceasedNik) return;
    const kpm = kpmList.find((k) => k.nik === pendingDeceasedNik);
    if (!kpm) return;
    const note = el("deceasedNote").value.trim();
    try {
      await toggleDeceasedBackend(kpm, true, note);
      const st = getRecordState(kpm.nik);
      st.deceased = true;
      st.deceasedNote = note;
      saveLocalState();
      closeDeceasedModal();
      showToast(`${kpm.nama} ditandai meninggal (tidak wajib upload).`);
      runCurrentSearch();
      renderMonitor();
    } catch (err) {
      showToast(err.message);
    }
  });

  const res = await fetch("data/kpm.json");
  kpmList = await res.json();
  await detectBackendAndLoadState();
  populateFilters();
  renderMonitor();
}

init();
