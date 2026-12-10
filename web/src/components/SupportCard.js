import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { HeartHandshake, Phone } from 'lucide-react';
import { useT } from '../i18n';
import { HELPLINES } from '../lib/safety';
/** Shown when a memory or question sounds like the person may harm themselves: warm words and free helplines. */
export function SupportCard() {
    const { t } = useT();
    return (_jsxs("section", { role: "note", className: "flex flex-col gap-3 rounded-[20px] bg-sage p-4 text-sage-ink", children: [_jsxs("span", { className: "flex items-center gap-2 text-[1.0625rem] font-bold", children: [_jsx(HeartHandshake, { size: 20, "aria-hidden": true }), t('safety.title')] }), _jsx("p", { className: "m-0 text-base", children: t('safety.body') }), _jsx("div", { className: "flex flex-col gap-2", children: HELPLINES.map((h) => (_jsxs("a", { href: `tel:${h.number}`, className: "flex min-h-14 items-center gap-3 rounded-2xl bg-surface px-4 font-semibold text-ink no-underline", children: [_jsx(Phone, { size: 18, "aria-hidden": true }), _jsx("span", { className: "flex-1", children: t(h.key) }), _jsx("span", { className: "tabular-nums", children: h.number })] }, h.number))) })] }));
}
