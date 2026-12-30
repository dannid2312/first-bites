const COPY = {
  login: {
    title: "Sign in",
    intro: "Welcome back.",
    submit: "Sign in",
    busy: "Signing in…",
    switchText: "New here?",
    switchLabel: "Create an account",
    switchHref: "#register"
  },
  register: {
    title: "Create your account",
    intro: "Your journal is private to you.",
    submit: "Create account",
    busy: "Creating account…",
    switchText: "Already have an account?",
    switchLabel: "Sign in",
    switchHref: "#login"
  }
};

const el = id => document.getElementById(id);
const currentMode = () => (window.location.hash === "#register" ? "register" : "login");

function showError(message, field) {
  el("formError").textContent = message;
  el("formError").classList.toggle("hidden", !message);
  if (field) el(field).focus();
}

function renderMode() {
  const mode = currentMode();
  const copy = COPY[mode];
  const isRegister = mode === "register";
  el("formTitle").textContent = copy.title;
  el("formIntro").textContent = copy.intro;
  el("submitBtn").textContent = copy.submit;
  el("switchText").textContent = copy.switchText;
  el("switchLink").textContent = copy.switchLabel;
  el("switchLink").href = copy.switchHref;
  el("passwordHint").classList.toggle("hidden", !isRegister);
  el("confirmField").classList.toggle("hidden", !isRegister);
  el("password").autocomplete = isRegister ? "new-password" : "current-password";
  showError("");
}

el("accountForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const mode = currentMode();
  const username = el("username").value.trim().toLowerCase();
  const password = el("password").value;

  if (!username) return showError("Enter your username or email.", "username");
  if (!password) return showError("Enter your password.", "password");
  if (mode === "register") {
    if (password.length < MIN_PASSWORD_LENGTH) {
      return showError(`Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`, "password");
    }
    if (password !== el("confirm").value) return showError("The two passwords don't match.", "confirm");
  }

  showError("");
  el("submitBtn").disabled = true;
  el("submitBtn").textContent = COPY[mode].busy;
  try {
    const res = await fetch(`/api/${mode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password_key: await derivePasswordKey(username, password) })
    });
    if (res.ok) {
      window.location.replace("/journal");
      return;
    }
    const data = await res.json().catch(() => ({}));
    showError(data.error || "Something went wrong. Please try again.");
  } catch {
    showError("Could not reach the server. Check your connection and try again.");
  }
  el("submitBtn").disabled = false;
  el("submitBtn").textContent = COPY[currentMode()].submit;
});

window.addEventListener("hashchange", renderMode);
renderMode();
