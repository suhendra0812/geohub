import { useState } from 'react';
import { DatasetFieldSchema } from '../../types/map';
import { useLanguage } from '../../i18n';

interface FeatureEditorModalProps {
  title: string;
  schema: DatasetFieldSchema[];
  geometryType: string;
  showName?: boolean;
  nameLabel?: string;
  initialName?: string;
  onSave: (props: Record<string, unknown>, name?: string) => void;
  onCancel: () => void;
}

export default function FeatureEditorModal({
  title,
  schema,
  geometryType,
  showName,
  nameLabel,
  initialName,
  onSave,
  onCancel
}: FeatureEditorModalProps) {
  const { t } = useLanguage();
  const [name, setName] = useState(initialName || '');
  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    schema.forEach((f) => (init[f.name] = ''));
    return init;
  });

  const handleSave = () => {
    const props: Record<string, unknown> = {};
    schema.forEach((field) => {
      const raw = (values[field.name] ?? '').trim();
      if (raw === '') return;
      const type = field.dataType || 'text';
      if (type === 'integer') props[field.name] = parseInt(raw, 10);
      else if (type === 'decimal') props[field.name] = parseFloat(raw);
      else if (type === 'boolean')
        props[field.name] = raw.toLowerCase() === 'true' || raw === '1' || raw === 'ya';
      else if (type === 'date') props[field.name] = raw;
      else props[field.name] = raw;
    });
    onSave(props, name.trim());
  };

  const fieldLabel = (name: string) => schema.find((s) => s.name === name)?.alias || name;

  return (
    <div className="attr-editor-overlay" onClick={onCancel}>
      <div className="attr-editor-modal" onClick={(e) => e.stopPropagation()}>
        <div className="attr-editor-header">
          <h4>{title}</h4>
          <button className="drawer-close-btn" onClick={onCancel}>
            ✕
          </button>
        </div>
        <div className="attr-editor-body">
          <div className="attr-editor-geom">
            <span className={`badge-${geometryType.replace('Multi', '').toLowerCase()}`}>
              {geometryType}
            </span>
          </div>
          {showName && (
            <label className="attr-editor-row">
              <span className="attr-editor-label">{nameLabel || t('attr.nameField')}</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('attr.namePlaceholder')}
              />
            </label>
          )}
          {schema.length === 0 && !showName && (
            <div className="attr-editor-note">{t('attr.editorNoFields')}</div>
          )}
          {schema.map((field) => (
            <label className="attr-editor-row" key={field.name}>
              <span className="attr-editor-label">{fieldLabel(field.name)}</span>
              <input
                type={
                  field.dataType === 'integer' || field.dataType === 'decimal'
                    ? 'number'
                    : field.dataType === 'date'
                    ? 'date'
                    : 'text'
                }
                value={values[field.name] ?? ''}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                }
                placeholder={
                  field.dataType === 'boolean'
                    ? 'true/false'
                    : field.dataType === 'integer' || field.dataType === 'decimal'
                    ? '0'
                    : '...'
                }
              />
            </label>
          ))}
        </div>
        <div className="attr-editor-footer">
          <button className="attr-editor-btn cancel" onClick={onCancel}>
            {t('attr.cancel')}
          </button>
          <button className="attr-editor-btn save" onClick={handleSave}>
            {t('attr.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
