import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { useT } from '../i18n';
import { checkPin, hasPin, isPin, resetPin, setPin, waitSeconds } from '../lib/pin';
import { Button, Sheet, toast } from './ui';
/** Asks for the 4-digit PIN, or has the user choose one (typed twice) when none is set yet or `create` is set. */
export function PinSheet({ open, onClose, onUnlock, create = false }) {
    const { t } = useT();
    const creating = create || !hasPin();
    const [forgot, setForgot] = useState(false);
    const [pin, setPinText] = useState('');
    const [first, setFirst] = useState(null); // create mode: the PIN typed the first time
    const [error, setError] = useState('');
    useEffect(() => { if (open) {
        setPinText('');
        setFirst(null);
        setError('');
        setForgot(false);
    } }, [open]);
    async function submit(value) {
        if (!isPin(value))
            return;
        setPinText('');
        if (creating) {
            if (first === null) {
                setFirst(value);
                setError('');
                return;
            }
            if (value !== first) {
                setFirst(null);
                setError(t('pin.mismatch'));
                return;
            }
            await setPin(value);
            return onUnlock();
        }
        const wait = waitSeconds();
        if (wait)
            return setError(t('pin.wait', { n: wait }));
        if (await checkPin(value))
            return onUnlock();
        setError(waitSeconds() ? t('pin.wait', { n: waitSeconds() }) : t('pin.wrong'));
    }
    const title = creating ? (first === null ? t('pin.create') : t('pin.confirm')) : t('pin.enter');
    if (forgot) {
        return (_jsxs(Sheet, { open: open, onClose: onClose, label: t('pin.resetTitle'), children: [_jsx("h2", { className: "m-0 text-[1.375rem] font-bold", children: t('pin.resetTitle') }), _jsx("p", { className: "mt-2 mb-6 text-lg text-body", children: t('pin.resetBody') }), _jsxs("div", { className: "grid grid-cols-2 gap-3", children: [_jsx(Button, { onClick: () => setForgot(false), children: t('c.cancel') }), _jsx(Button, { variant: "danger", onClick: async () => { toast(t('pin.resetDone', { n: await resetPin() })); onClose(); }, children: t('pin.reset') })] })] }));
    }
    return (_jsx(Sheet, { open: open, onClose: onClose, label: title, children: _jsxs("form", { className: "flex flex-col items-center gap-4 text-center", onSubmit: (e) => { e.preventDefault(); submit(pin); }, children: [_jsx("span", { className: "flex size-14 items-center justify-center rounded-full bg-lav-soft text-primary", children: _jsx(Lock, { "aria-hidden": true }) }), _jsx("h2", { className: "m-0 text-[1.375rem] font-bold", children: title }), creating && first === null && _jsx("p", { className: "m-0 text-base text-muted", children: t('pin.createHint') }), _jsx("input", { value: pin, autoFocus: true, type: "password", inputMode: "numeric", autoComplete: "off", maxLength: 4, "aria-label": title, "aria-invalid": !!error, "aria-describedby": error ? 'pin-error' : undefined, onChange: (e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 4); setPinText(v); if (v.length === 4)
                        submit(v); }, className: "h-16 w-48 rounded-2xl border-[1.5px] border-line-strong bg-surface text-center text-[2rem] tracking-[0.6em] text-ink outline-none focus:border-primary" }), _jsx("p", { id: "pin-error", role: "alert", className: "m-0 min-h-6 text-base font-semibold text-danger", children: error }), _jsxs("div", { className: "grid w-full grid-cols-2 gap-3", children: [_jsx(Button, { type: "button", onClick: onClose, children: t('c.cancel') }), _jsx(Button, { variant: "primary", disabled: !isPin(pin), children: t('pin.ok') })] }), !creating && _jsx("button", { type: "button", onClick: () => setForgot(true), className: "min-h-12 cursor-pointer bg-transparent text-base font-semibold text-primary underline", children: t('pin.forgot') })] }) }));
}
