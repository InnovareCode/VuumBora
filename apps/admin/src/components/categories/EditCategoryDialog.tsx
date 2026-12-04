import { useId, useRef, useState, type FormEvent } from 'react';
import { useApi } from '../../context/ApiContext';
import { errorMessage, type AdminRideCategory } from '../../api';
import { categoryRejectionMessage } from '../../lib/categoryFeedback';
import { Dialog } from '../Dialog';
import { AuthAlert } from '../auth/AuthAlert';
import { controlClass } from '../email/SettingField';

/**
 * Nome, descrição e ordem — vale para `dono` e `operacao` (sem reautenticação, contrato §3.2). Ligar/
 * desligar e liberação jurídica NÃO moram aqui: são `ToggleCategoryDialog`/`GrantLegalClearanceDialog`,
 * só para `dono`.
 */
export function EditCategoryDialog({
  category,
  onClose,
  onSaved,
  onConflict,
}: {
  readonly category: AdminRideCategory;
  readonly onClose: () => void;
  readonly onSaved: (next: AdminRideCategory) => void;
  /** `409 config_conflict`: a lista inteira precisa recarregar — este diálogo só fecha e avisa. */
  readonly onConflict: () => void;
}) {
  const api = useApi();
  const titleId = useId();
  const nameId = useId();
  const descriptionId = useId();
  const sortOrderId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(category.name);
  const [description, setDescription] = useState(category.description);
  const [sortOrder, setSortOrder] = useState(String(category.sortOrder));
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; description?: string; sortOrder?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const dirty = name.trim() !== category.name.trim() || description.trim() !== category.description.trim() || sortOrder.trim() !== String(category.sortOrder);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving || !dirty) return;
    setFormError(null);
    setFieldErrors({});

    const sortOrderNumber = Number(sortOrder);
    if (!Number.isInteger(sortOrderNumber) || sortOrderNumber < 0) {
      setFieldErrors({ sortOrder: 'Use um número inteiro de 0 em diante.' });
      return;
    }

    const patch: Record<string, unknown> = { expectedConfigVersion: category.configVersion };
    if (name.trim() !== category.name.trim()) patch['name'] = name.trim();
    if (description.trim() !== category.description.trim()) patch['description'] = description.trim();
    if (sortOrderNumber !== category.sortOrder) patch['sortOrder'] = sortOrderNumber;

    setSaving(true);
    const result = await api.category.save(category.slug, patch);
    setSaving(false);
    if (result.ok) {
      onSaved(result.data);
      return;
    }
    const error = result.error;
    if (error.kind === 'validation') {
      const next: { name?: string; description?: string; sortOrder?: string } = {};
      for (const field of Object.keys(error.fields)) {
        if (field === 'name') next.name = 'O nome precisa ter de 2 a 40 caracteres.';
        if (field === 'description') next.description = 'A descrição precisa ter de 2 a 140 caracteres.';
        if (field === 'sortOrder') next.sortOrder = 'Use um número inteiro de 0 a 32767.';
      }
      if (Object.keys(next).length > 0) {
        setFieldErrors(next);
        return;
      }
    }
    if (error.kind === 'conflict' && error.reason === 'config_conflict') {
      onConflict();
      return;
    }
    setFormError(categoryRejectionMessage(error) ?? errorMessage(error));
  }

  return (
    <Dialog titleId={titleId} title={`Editar — ${category.name}`} onClose={onClose} busy={saving}>
      {formError && <AuthAlert kind="error" className="mb-4">{formError}</AuthAlert>}
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor={nameId} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
            Nome
          </label>
          <input
            id={nameId}
            ref={nameRef}
            type="text"
            value={name}
            aria-invalid={fieldErrors.name ? true : undefined}
            onChange={(e) => setName(e.target.value)}
            className={controlClass}
          />
          {fieldErrors.name && <p className="text-caption font-semibold text-danger">{fieldErrors.name}</p>}
        </div>

        <div className="space-y-1.5">
          <label htmlFor={descriptionId} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
            Descrição
          </label>
          <input
            id={descriptionId}
            type="text"
            value={description}
            aria-invalid={fieldErrors.description ? true : undefined}
            onChange={(e) => setDescription(e.target.value)}
            className={controlClass}
          />
          {fieldErrors.description && <p className="text-caption font-semibold text-danger">{fieldErrors.description}</p>}
        </div>

        <div className="space-y-1.5">
          <label htmlFor={sortOrderId} className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
            Ordem de exibição
          </label>
          <input
            id={sortOrderId}
            type="number"
            min={0}
            max={32767}
            step={1}
            value={sortOrder}
            aria-invalid={fieldErrors.sortOrder ? true : undefined}
            onChange={(e) => setSortOrder(e.target.value)}
            className={controlClass}
          />
          {fieldErrors.sortOrder && <p className="text-caption font-semibold text-danger">{fieldErrors.sortOrder}</p>}
          <p className="text-caption text-text-muted">Categorias com número menor aparecem primeiro na tela de preço.</p>
        </div>

        <div className="flex flex-col gap-2 pt-1 sm:flex-row-reverse">
          <button
            type="submit"
            aria-disabled={!dirty || saving}
            onClick={(e) => {
              if (!dirty || saving) e.preventDefault();
            }}
            className="flex h-11 items-center justify-center rounded-xl bg-cta text-small font-bold text-on-cta outline-none transition-colors hover:bg-cta-pressed focus-visible:ring-2 focus-visible:ring-info aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-cta sm:flex-1"
          >
            {saving ? 'Salvando…' : 'Salvar'}
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="flex h-11 items-center justify-center rounded-xl border border-border-control text-small font-bold text-text outline-none transition-colors hover:bg-elevated focus-visible:ring-2 focus-visible:ring-info disabled:opacity-60 sm:flex-1"
          >
            Cancelar
          </button>
        </div>
      </form>
    </Dialog>
  );
}
