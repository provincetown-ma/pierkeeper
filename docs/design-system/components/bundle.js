/* @ds-bundle: {"format":4,"namespace":"HarborMaster","components":[{"name":"Button"},{"name":"SaveButton"},{"name":"Segmented"},{"name":"Tabs"},{"name":"ActionMenu"},{"name":"TextField"},{"name":"FormStep"},{"name":"Notice"},{"name":"Flash"},{"name":"StatusBadge"},{"name":"CountBadge"},{"name":"Card"},{"name":"PageShell"},{"name":"DetailGrid"},{"name":"DetailRow"},{"name":"RecordCard"},{"name":"ResidentBar"},{"name":"AdminBar"}]} */
(function () {
  var React = window.React;
  var h = React.createElement;
  function cx() { return Array.prototype.filter.call(arguments, Boolean).join(" "); }
  function omit(o, keys) { var r = {}; for (var k in o) if (keys.indexOf(k) < 0) r[k] = o[k]; return r; }
  function money(c) { return "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

  // web/src/ui/Button.tsx
  function Button(p) {
    var variant = p.variant || "primary", size = p.size || "md";
    var rest = omit(p, ["variant", "size", "className", "children"]);
    rest.className = cx("hm-btn", size === "sm" && "hm-btn-sm", variant === "secondary" ? "hm-btn-secondary" : "hm-btn-primary", p.className);
    return h("button", rest, p.children);
  }

  // web/src/ui/SaveButton.tsx — `saved` stands in for the source's internal "just saved" moment.
  function SaveButton(p) {
    var rest = omit(p, ["dirty", "busy", "saved", "label"]);
    rest.type = "submit";
    rest.disabled = !!p.busy || !p.dirty;
    return h(Button, rest, p.busy ? "Saving…" : p.saved ? "Saved ✓" : (p.label || "Save"));
  }

  // web/src/ui/Segmented.tsx
  function Segmented(p) {
    return h("div", { role: "radiogroup", "aria-label": p.label, className: "hm-seg" },
      p.options.map(function (o) {
        return h("button", { key: o.value, type: "button", role: "radio", "aria-checked": o.value === p.value,
          onClick: function () { p.onChange && p.onChange(o.value); } }, o.label);
      }));
  }

  // web/src/ui/Tabs.tsx
  function Tabs(p) {
    return h("div", { role: "tablist", "aria-label": p.label, className: "hm-tabs" },
      p.tabs.map(function (t) {
        return h("button", { key: t.key, type: "button", role: "tab", "aria-selected": t.key === p.value, className: "hm-tab",
          onClick: function () { p.onChange && p.onChange(t.key); } },
          t.label, t.count != null ? h("span", { className: "hm-tab-count" }, t.count) : null);
      }));
  }

  // web/src/ui/ActionMenu.tsx
  function ActionMenu(p) {
    var lines = p.lines || [];
    return h("div", { role: "group", "aria-label": p.label, className: "hm-menu" },
      h("div", { className: "hm-menu-q" }, p.question),
      lines.length ? h("ul", null, lines.map(function (l) { return h("li", { key: l }, l); })) : null,
      p.note ? h("div", { style: { color: "var(--slate-600)" } }, p.note) : null,
      h("div", { className: "hm-menu-opts", style: p.options.length > 1 ? null : { gridTemplateColumns: "1fr" } },
        p.options.map(function (o) {
          return h("button", { key: o.label, type: "button", disabled: !!p.busy, onClick: o.onSelect,
            className: cx("hm-opt", o.tone === "danger" && "hm-opt-danger") },
            h("span", { className: "hm-opt-label" }, o.label),
            h("span", { className: "hm-opt-desc" }, o.description));
        })),
      h("button", { type: "button", className: "hm-link-btn", onClick: p.onDismiss }, p.dismissLabel));
  }

  // web/src/ui/TextField.tsx + web/src/lib/formErrors.tsx
  function TextField(p) {
    var rest = omit(p, ["label", "error"]);
    rest.className = cx("hm-input", p.error && "hm-input-error");
    return h("label", { className: "hm-field" },
      h("span", { className: "hm-label" }, p.label),
      h("input", rest),
      p.error ? h("span", { className: "hm-field-error" }, p.error) : null);
  }

  // web/src/ui/FormStep.tsx
  function FormStep(p) {
    var id = "form-step-" + p.n;
    return h("section", { className: p.compact ? "hm-stack" : "hm-section hm-section-sm", "aria-labelledby": id },
      h("h2", { id: id, className: "hm-section-title", style: p.compact ? { marginBottom: 4 } : { marginBottom: 12 } },
        h("span", { className: "hm-step-n" }, p.n), p.title),
      p.children);
  }

  // web/src/auth/ui.tsx (Notice)
  function Notice(p) {
    return h("div", { className: cx("hm-notice", "hm-notice-" + (p.kind || "info")) }, p.children);
  }

  // web/src/flash/FlashProvider.tsx (the viewport, rendered in place)
  function Flash(p) {
    return h("div", { role: "status", "aria-live": "polite", className: "hm-flash-stack" },
      (p.flashes || []).map(function (f, i) {
        return h("div", { key: i, className: cx("hm-flash", "hm-notice-" + f.kind) },
          h("span", null, f.text),
          h("button", { type: "button", "aria-label": "Dismiss", onClick: function () { p.onDismiss && p.onDismiss(i); } }, "×"));
      }));
  }

  // web/src/pages/MyApplications.tsx (StatusBadge, PermitStatusBadge, ChargeStatusBadge) + web/src/ui/RecordCard.tsx (PaymentBadge)
  var TONES = {
    application: { submitted: "submitted", under_review: "amber", proposed: "sky", waitlisted: "violet", offered: "emerald",
      awaiting_applicant: "amber", approved: "blue", assigned: "green", granted: "green", rejected: "red", withdrawn: "muted" },
    permit: { active: "green", expired: "submitted", revoked: "red" },
    charge: { owed: "amber", paid: "green", void: "muted" },
    payment: { unbilled: "neutral", open: "amber", paid: "green", refunded: "refunded", void: "muted" }
  };
  var PAYMENT_LABEL = { unbilled: "Not billed", paid: "Paid", refunded: "Refunded", void: "Cancelled" };
  function StatusBadge(p) {
    var kind = p.kind || "application";
    var tone = (TONES[kind] || {})[p.status] || "neutral";
    var label = kind === "payment"
      ? (p.status === "open" ? money(p.balanceCents || 0) + " due" : PAYMENT_LABEL[p.status] || "Not billed")
      : p.label || String(p.status).replace("_", " ");
    return h("span", { className: cx("hm-badge", "hm-tone-" + tone, kind === "charge" && p.status === "void" && "hm-strike") }, label);
  }

  // web/src/nav/CountBadge.tsx
  function CountBadge(p) {
    if (!(p.count > 0)) return null;
    return h("span", { className: "hm-count", "aria-label": (p.count > 999 ? "More than 999" : p.count) + " " + p.label },
      p.count > 999 ? "999+" : p.count);
  }

  // web/src/ui/Card.tsx
  function Card(p) { return h("div", { className: cx("hm-card", p.className), style: p.style }, p.children); }

  // web/src/ui/PageShell.tsx
  function PageShell(p) {
    return h("main", { className: "hm-page" },
      h("div", { className: "hm-page-col", style: p.maxWidth ? { maxWidth: p.maxWidth } : null },
        p.backLink ? h("a", { href: p.backLink.to, className: "hm-back" }, "← " + p.backLink.label) : null,
        h("h1", { className: "hm-page-title" }, p.title),
        p.subtitle ? h("p", { className: "hm-page-sub" }, p.subtitle) : null,
        p.children));
  }

  // web/src/ui/DetailGrid.tsx
  function DetailGrid(p) {
    return h("section", { className: "hm-section" },
      p.title ? h("h2", { className: "hm-section-title" }, p.title) : null,
      h("dl", { className: "hm-dl" }, p.children));
  }
  function DetailItem(p) {
    return h("div", { className: p.wide ? "hm-wide" : null, style: { minWidth: 0 } },
      h("dt", { className: "hm-dt" }, p.label),
      h("dd", { className: "hm-dd", title: p.title }, p.children),
      p.sub ? h("dd", { className: "hm-dd-sub" }, p.sub) : null);
  }

  // web/src/ui/DetailRow.tsx
  function DetailRow(p) {
    return h("div", { className: "hm-detailrow" }, h("dt", null, p.label), h("dd", null, p.value));
  }

  // web/src/ui/RecordCard.tsx
  function RecordCard(p) {
    var r = p.record, personal = p.mode === "personal";
    var pendingNumber = r.statusKind === "permit" && r.status === "active" && !r.permitNumber;
    var facts = [personal ? null : r.typeName, r.reference,
      r.permitNumber ? "Permit #" + r.permitNumber : personal && pendingNumber ? "Permit # pending" : null,
      r.period, r.spotLabel].filter(Boolean);
    var fee = null;
    if (r.feeCents != null) {
      var parts = [(r.feeEstimated ? "Estimated fee " : "Fee ") + money(r.feeCents)];
      if (!r.feeEstimated && r.paidCents > 0 && r.paymentState === "open") parts.push(money(r.paidCents) + " paid", money(r.balanceCents) + " due");
      fee = h("div", { className: "hm-record-fee" }, parts.join(" · "));
    }
    return h("li", { className: "hm-record" },
      h("a", { href: r.href || "#", className: "hm-stretch", "aria-label": "Open " + r.typeName,
        style: { position: "absolute", inset: 0, borderRadius: "inherit" } }),
      h("div", { className: "hm-record-top" },
        h("div", { style: { minWidth: 0 } },
          h("div", { className: personal ? "hm-record-name-personal" : "hm-record-name" }, personal ? r.typeName : r.who),
          facts.length ? h("div", { className: personal ? "hm-record-facts-personal" : "hm-record-facts" }, facts.join(" · ")) : null),
        h("div", { className: "hm-row", style: { gap: 6 } },
          h(StatusBadge, { kind: r.statusKind === "permit" ? "permit" : "application", status: r.status }),
          pendingNumber && !personal ? h("span", { className: "hm-badge hm-tone-amber" }, "Pending #") : null,
          r.conditional ? h("span", { className: "hm-badge hm-tone-amber" }, "Conditional") : null,
          r.paymentState ? h(StatusBadge, { kind: "payment", status: r.paymentState, balanceCents: r.balanceCents }) : null)),
      fee,
      r.next ? h("div", { className: cx("hm-record-next", p.needsAction && "hm-record-next-act") },
        (p.needsAction && !personal ? "Next: " : "") + r.next) : null,
      p.children,
      p.actions ? h("div", { className: "hm-record-actions" }, p.actions) : null);
  }

  function OceanWaves() {
    return h("svg", { className: "hm-admin-waves", viewBox: "0 0 1440 80", preserveAspectRatio: "none", "aria-hidden": "true", focusable: "false" },
      h("path", { d: "M0 50C180 82 330 12 540 40S850 84 1060 42S1300 12 1440 30V80H0Z", fill: "currentColor", opacity: ".05" }),
      h("path", { d: "M0 68C210 22 350 84 570 58S920 20 1110 52S1320 76 1440 48V80H0Z", fill: "currentColor", opacity: ".04" }),
      h("path", { d: "M0 50C180 82 330 12 540 40S850 84 1060 42S1300 12 1440 30", fill: "none", stroke: "currentColor", strokeWidth: 1, opacity: ".12", vectorEffect: "non-scaling-stroke" }));
  }

  // web/src/nav/ResidentBar.tsx (desktop width)
  function ResidentBar(p) {
    var links = p.links || ["Map", "Available", "Apply", "My permits"];
    return h("header", { className: "hm-ocean-bar hm-resident-bar" }, h(OceanWaves), h("nav", { "aria-label": "Main", className: "hm-bar hm-bar-resident" },
      h("a", { href: "#", className: "hm-bar-name" }, p.municipality),
      links.map(function (l) { return h("a", { key: l, href: "#", className: "hm-navlink", "aria-current": l === p.current ? "page" : null }, l); }),
      h("div", { className: "hm-bar-right" },
        p.admin ? h("a", { href: "#", className: "hm-manage" }, "Manage harbor", h(CountBadge, { count: p.openCount || 0, label: "applications awaiting review" })) : null,
        p.dueCents > 0 ? h("a", { href: "#", className: "hm-balance hm-balance-due" }, money(p.dueCents) + " due") : null,
        p.signedIn === false
          ? [h("a", { key: "in", href: "#", className: "hm-navlink" }, "Sign in"),
             h("a", { key: "up", href: "#", className: "hm-bar-btn-light" }, "Create account")]
          : h("a", { href: "#", className: "hm-navlink" }, "My account ▾"))));
  }

  // web/src/nav/AdminNav.tsx + AdminNav.css (the ocean blue bar, desktop width)
  function AdminBar(p) {
    var tenant = !p.platform;
    var n = p.actionCount || 0;
    var bell = h("button", { type: "button", className: "hm-bell", "aria-label": n === 0 ? "Notifications, nothing to do" : "Notifications, " + n + " to do" },
      h("svg", { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
        h("path", { d: "M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" }), h("path", { d: "M13.7 21a2 2 0 0 1-3.4 0" })),
      n > 0 ? h("span", { className: "hm-bell-count", "aria-hidden": "true" }, n > 99 ? "99+" : n) : null);
    return h("header", { className: "hm-admin-bar hm-ocean-bar" }, h(OceanWaves),
      h("nav", { "aria-label": "Admin", className: "hm-bar hm-bar-admin" },
        h("div", { className: "hm-bar-title" },
          h("span", null, tenant ? p.municipality : "HarborMaster"),
          h("span", { className: "hm-chip-admin" }, tenant ? "Management Panel" : "Platform")),
        h("div", { className: "hm-bar-right" },
          tenant ? h("a", { href: "#", className: "hm-bar-btn-light" }, "+ Issue a permit") : null,
          tenant && p.canSell ? h("a", { href: "#", className: "hm-bar-btn-light" }, "+ Sell a Product") : null,
          tenant ? bell : null,
          p.email ? h("span", { className: "hm-bar-email" }, p.email) : null,
          h("a", { href: "#", className: "hm-bar-btn-dark" }, "← Exit admin"),
          h("button", { type: "button", className: "hm-bar-btn-dark hm-bar-btn-quiet" }, "Sign out"))));
  }

  window.HarborMaster = Object.assign(window.HarborMaster || {}, {
    Button: Button, SaveButton: SaveButton, Segmented: Segmented, Tabs: Tabs, ActionMenu: ActionMenu,
    TextField: TextField, FormStep: FormStep, Notice: Notice, Flash: Flash, StatusBadge: StatusBadge,
    CountBadge: CountBadge, Card: Card, PageShell: PageShell, DetailGrid: DetailGrid, DetailItem: DetailItem,
    DetailRow: DetailRow, RecordCard: RecordCard, ResidentBar: ResidentBar, AdminBar: AdminBar
  });
})();
