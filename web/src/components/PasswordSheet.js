import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useT } from '../i18n';
import { Button, Sheet } from './ui';
const MIN = 6;
/** Backup password: typed twice when making a backup (`choose`), once when opening one. onSubmit throws on a wrong password. */
export function PasswordSheet({ open, choose, onClose, onSubmit }) {
    const { t } = useT();
    const [pw, setPw] = useState('');
    const [again, setAgain] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => { if (open) {
        setPw('');
        setAgain('');
        setError('');
        setBusy(false);
    } }, [open]);
    async function submit() {
        if (pw.length < MIN)
            return setError(t('backup.tooShort', { n: MIN }));
        if (choose && pw !== again)
            return setError(t('backup.mismatch'));
        setBusy(true);
        try {
            await onSubmit(pw);
        }
        catch {
            setError(t('backup.wrong'));
            setBusy(false);
        }
    }
    const title = choose ? t('backup.chooseTitle') : t('backup.enterTitle');
    const field = 'min-h-14 w-full rounded-2xl border-[1.5px] border-line-strong bg-surface px-4 text-lg text-ink outline-none focus:border-primary';
    return (_jsx(Sheet, { open: open, onClose: onClose, label: title, children: _jsxs("form", { className: "flex flex-col gap-3", onSubmit: (e) => { e.preventDefault(); submit(); }, children: [_jsx("span", { className: "flex size-14 items-center justify-center rounded-full bg-lav-soft text-primary", children: _jsx(KeyRound, { "aria-hidden": true }) }), _jsx("h2", { className: "m-0 text-[1.375rem] font-bold", children: title }), _jsx("p", { className: "m-0 text-base text-muted", children: choose ? t('backup.chooseHint') : t('backup.enterHint') }), _jsx("input", { type: "password", autoFocus: true, autoComplete: choose ? 'new-password' : 'current-password', value: pw, onChange: (e) => setPw(e.target.value), "aria-label": t('backup.password'), placeholder: t('backup.password'), className: field, "aria-describedby": error ? 'pw-error' : undefined }), choose && _jsx("input", { type: "password", autoComplete: "new-password", value: again, onChange: (e) => setAgain(e.target.value), "aria-label": t('backup.again'), placeholder: t('backup.again'), className: field }), _jsx("p", { id: "pw-error", role: "alert", className: "m-0 min-h-6 text-base font-semibold text-danger", children: error }), _jsxs("div", { className: "grid grid-cols-2 gap-3", children: [_jsx(Button, { type: "button", onClick: onClose, children: t('c.cancel') }), _jsx(Button, { variant: "primary", disabled: busy || !pw, children: busy ? '…' : choose ? t('backup.make') : t('backup.open') })] })] }) }));
}
