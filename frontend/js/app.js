
const API_BASE = "http://localhost:4000";


const socket = io(API_BASE);


let TOKEN = localStorage.getItem("token") || null;


const authContainer = document.getElementById("auth-container");
const loginSection = document.getElementById("login-section");
const registerSection = document.getElementById("register-section");
const mainContent = document.getElementById("main-content");
const logoutBtn = document.getElementById("logout");
const videosContainer = document.getElementById("videos");
const statusDiv = document.getElementById("status");
const player = document.getElementById("player");


function setToken(token) {
  TOKEN = token;
  if (token) {
    localStorage.setItem("token", token);
    authContainer.style.display = "none";
    mainContent.style.display = "block";
    logoutBtn.style.display = "inline-block";
    document.body.style.background = "#fff";
    loadVideos();
  } else {
    localStorage.removeItem("token");
    authContainer.style.display = "flex";
    loginSection.style.display = "block";
    registerSection.style.display = "none";
    mainContent.style.display = "none";
    logoutBtn.style.display = "none";
    document.body.style.background = "#f0f2f5";
  }
}


document.getElementById("show-register").onclick = () => {
  loginSection.style.display = "none";
  registerSection.style.display = "block";
};

document.getElementById("show-login").onclick = () => {
  registerSection.style.display = "none";
  loginSection.style.display = "block";
};


document.getElementById("register").onclick = async () => {
  const email = document.getElementById("reg-email").value.trim();
  const password = document.getElementById("reg-password").value.trim();
  const org = document.getElementById("reg-org").value.trim();
  const role = document.getElementById("reg-role").value;

  try {
    const res = await fetch(`${API_BASE}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, orgName: org, role }),
    });
    const j = await res.json();
    if (j.token) {
      alert("✅ Registered successfully!");
      setToken(j.token);
    } else alert(j.error || "Registration failed.");
  } catch (err) {
    console.error(err);
    alert("Server error during registration.");
  }
};


document.getElementById("login").onclick = async () => {
  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value.trim();

  try {
    const res = await fetch(`${API_BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const j = await res.json();
    if (j.token) {
      alert("✅ Logged in successfully!");
      setToken(j.token);
    } else alert(j.error || "Invalid credentials.");
  } catch (err) {
    console.error(err);
    alert("Server error during login.");
  }
};


logoutBtn.onclick = () => {
  setToken(null);
  alert("👋 Logged out successfully.");
};


document.getElementById("upload").onclick = async () => {
  const fileInput = document.getElementById("file");
  if (!fileInput.files.length) return alert("Please select a video first.");
  const f = fileInput.files[0];
  const fd = new FormData();
  fd.append("video", f);

  const xhr = new XMLHttpRequest();
  xhr.open("POST", `${API_BASE}/api/videos/upload`, true);
  xhr.setRequestHeader("Authorization", "Bearer " + TOKEN);

  xhr.upload.onprogress = (ev) => {
    if (ev.lengthComputable)
      statusDiv.innerText = "Uploading " + Math.round((ev.loaded / ev.total) * 100) + "%";
  };

  xhr.onload = () => {
    try {
      const r = JSON.parse(xhr.responseText);
      if (r.ok) {
        statusDiv.innerText = "Uploaded, analyzing...";
        startMonitor(r.videoId);
      } else {
        alert(r.error || "Upload error");
      }
    } catch {
      alert("Unexpected response from server.");
    }
  };

  xhr.onerror = () => alert("Upload failed. Check backend or network.");
  xhr.send(fd);
};


async function loadVideos() {
  if (!TOKEN) return;
  try {
    const res = await fetch(`${API_BASE}/api/videos`, {
      headers: { Authorization: "Bearer " + TOKEN },
    });
    const j = await res.json();
    videosContainer.innerHTML = "";

    if (j.videos && j.videos.length) {
      j.videos.forEach((v) => {
        const d = document.createElement("div");
        d.className = "video-item";
        d.innerHTML = `
          <div class="video-header">
            <strong>${v.original_name || "video-" + v.id}</strong>
            <div class="muted">${new Date(v.created_at).toLocaleString()}</div>
          </div>
          <div class="video-meta">
            <span class="badge ${v.status}">${v.status}</span>
            <span class="badge label-${v.sensitivity_label || "unknown"}">${v.sensitivity_label || ""}</span>
            <button onclick="play('${v.filename}')">▶️ Play</button>
          </div>
        `;
        videosContainer.appendChild(d);
      });
    } else {
      videosContainer.innerHTML = `<p class="muted">No videos uploaded yet.</p>`;
    }
  } catch (err) {
    console.error("loadVideos() error:", err);
  }
}


function play(filename) {
  player.style.display = "block";
  player.src = `${API_BASE}/uploads/${filename}`;
  player.play();
}


function startMonitor(videoId) {
  const room = "processing:" + videoId;
  socket.emit("join", room);
  socket.on("progress", (data) => {
    if (data.videoId && data.videoId !== videoId) return;
    statusDiv.innerText = `Processing: ${data.step || ""} ${data.percent || ""}% ${data.label || ""}`;
    if (data.step === "done") {
      setTimeout(loadVideos, 1000); 
    }
  });
}


if (TOKEN) setToken(TOKEN);
else setToken(null);
