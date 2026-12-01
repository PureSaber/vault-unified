// Self-contained so the popup can inject the same engine used by inline.js.
function vaultUnifiedFillInputs(values, target = null) {
  if (!values.pageOrigin || location.origin !== values.pageOrigin) return { reason: "page-changed" };
  const visible = input => input instanceof HTMLInputElement && input.isConnected && !input.disabled && !input.readOnly
    && input.getBoundingClientRect().width > 0 && input.getBoundingClientRect().height > 0
    && getComputedStyle(input).visibility === "visible" && getComputedStyle(input).opacity !== "0";
  // Autocomplete may include section/shipping tokens before the field name.
  const autocomplete = input => (input.autocomplete || "").toLowerCase().split(/\s+/);
  const has = (input, token) => autocomplete(input).includes(token);
  const kind = input => !visible(input) || has(input, "new-password") ? null
    : has(input, "one-time-code") && ["text", "tel", "number"].includes(input.type) ? "otp"
    : input.type === "password" ? "password" : ["text", "email", "tel"].includes(input.type) ? "username" : null;
  if (values.kind) return kind(target);
  const scopeOf = input => input.form || input.closest('[role="form"], fieldset, section, article') || input.getRootNode();
  const inputs = [...(target?.getRootNode() || document).querySelectorAll("input")].filter(visible);
  const fieldsIn = input => inputs.filter(field => scopeOf(field) === scopeOf(input));
  const usernameFor = (fields, password) => {
    const candidates = fields.filter(input => kind(input) === "username");
    const explicit = candidates.filter(input => has(input, "username") || has(input, "email")
      || input.type === "email" || /user|email|login|account|identifier/i.test(`${input.name} ${input.id}`));
    return explicit.length === 1 ? explicit[0] : password && candidates.length === 1 ? candidates[0] : null;
  };
  const loginPlan = (password, username = usernameFor(fieldsIn(password), password)) => ({
    mode: username ? "login" : "password", username, passwords: [password], anchor: password, scope: scopeOf(password),
  });
  const plansFor = () => {
    if (values.otp) return inputs.filter(input => kind(input) === "otp").map(otp => ({ mode: "otp", otp, anchor: otp, scope: scopeOf(otp) }));
    const plans = [], seen = new Set();
    for (const input of inputs) {
      const scope = scopeOf(input);
      if (seen.has(scope)) continue;
      seen.add(scope);
      const fields = fieldsIn(input);
      const passwords = fields.filter(field => field.type === "password");
      const newPasswords = passwords.filter(field => has(field, "new-password"));
      if ((values.newPassword || values.capture) && newPasswords.length) {
        plans.push({ mode: "new", username: usernameFor(fields, newPasswords[0]), passwords: newPasswords, anchor: newPasswords[0], scope });
        continue;
      }
      if (values.newPassword) continue;
      const current = passwords.filter(field => has(field, "current-password"));
      const loginPasswords = current.length ? current : passwords.filter(field => !has(field, "new-password"));
      plans.push(...loginPasswords.map(password => loginPlan(password)));
      if (!passwords.length && !values.capture) {
        const username = usernameFor(fields);
        if (username) plans.push({ mode: "username", username, anchor: username, scope });
      }
    }
    return plans;
  };
  let selection = values.selection;
  if (values.plan) {
    const mode = kind(target);
    if (!mode) return null;
    if (mode === "otp") return { mode, otp: target, anchor: target, scope: scopeOf(target) };
    if (mode === "password") return loginPlan(target);
    const passwords = fieldsIn(target).filter(input => kind(input) === "password");
    return passwords.length === 1 ? loginPlan(passwords[0], target) : { mode, username: target, anchor: target, scope: scopeOf(target) };
  }
  if (values.targetId) {
    selection = globalThis.__vaultUnifiedFillTargets?.get(values.targetId);
    globalThis.__vaultUnifiedFillTargets = null;
    if (!selection) return { reason: "target-changed" };
  }
  if (!selection) {
    const plans = plansFor();
    // A focused field is an explicit location, even on pages with several forms.
    const focused = plans.filter(plan => [plan.username, plan.otp, ...(plan.passwords || [])].includes(document.activeElement));
    if (focused.length === 1) selection = focused[0];
    else if (plans.length === 1) selection = plans[0];
    else if (plans.length > 1) {
      const targets = new Map();
      const choices = plans.map((plan, index) => {
        const id = crypto.getRandomValues(new Uint32Array(2)).join("-"), input = plan.anchor;
        const form = input.form || input.closest('[role="form"], fieldset, section, article');
        const context = form?.getAttribute("aria-label") || form?.querySelector("legend,h1,h2,h3")?.textContent?.trim() || "";
        const field = input.getAttribute("aria-label") || input.labels?.[0]?.textContent?.trim() || input.placeholder || "";
        const fallback = plan.mode === "otp" ? (values.language === "zh" ? "验证码输入框" : "Verification-code field")
          : (values.language === "zh" ? "登录框" : "Login field");
        targets.set(id, plan);
        return { id, otp: plan.mode === "otp", label: `${index + 1}. ${[context, field].filter(Boolean).join(" · ") || fallback}` };
      });
      globalThis.__vaultUnifiedFillTargets = targets;
      return { reason: "choose-target", targets: choices };
    } else {
      const reason = inputs.some(input => has(input, "new-password")) ? "new-password-flow"
        : document.querySelector("iframe") ? "iframe"
        : [...document.querySelectorAll("*")].some(element => element.shadowRoot) ? "shadow-dom" : "no-password-field";
      return { reason };
    }
  }
  const { username, otp, passwords = [], mode } = selection;
  const fields = [username, otp, ...passwords].filter(Boolean);
  const valid = input => visible(input) && scopeOf(input) === selection.scope
    && (input === username ? kind(input) === "username" : input === otp ? kind(input) === "otp"
      : mode === "new" ? input.type === "password" && has(input, "new-password") : kind(input) === "password");
  if (!fields.every(valid)) return { reason: "target-changed" };
  if (values.capture) {
    if (!passwords[0]?.value) return { reason: "empty-password" };
    if (passwords.some(input => input.value !== passwords[0].value)) return { reason: "password-mismatch" };
    return { reason: "captured", username: username?.value || "", password: passwords[0].value };
  }
  if (otp && (!/^\d{6}(\d{2})?$/.test(values.otp || "") || !Number.isFinite(values.expiresAt) || Date.now() >= values.expiresAt)) return { reason: "otp-expired" };
  if (otp && otp.maxLength > 0 && otp.maxLength < values.otp.length) return { reason: "otp-target-too-short" };
  if (passwords.length && !values.password) return { reason: "empty-password" };
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  const updates = [[username, values.username], ...passwords.map(input => [input, values.password]), [otp, values.otp]];
  for (const [input, value] of updates) {
    if (!input || typeof value !== "string" || !value) continue;
    // Input handlers can replace later fields. Never write to a detached or repurposed field.
    if (!valid(input)) return { reason: "target-changed" };
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  }
  return { username: Boolean(username && values.username), password: passwords.length > 0,
    reason: otp ? "otp-filled" : mode === "new" ? "new-filled" : "filled" };
}
