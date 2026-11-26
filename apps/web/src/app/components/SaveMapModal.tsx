import React from 'react';
import { BasemapOption } from '../../types/map';
import { tx } from '../../i18n';

interface SaveMapModalProps {
  saving: boolean;
  title: string;
  setTitle: (v: string) => void;
  desc: string;
  setDesc: (v: string) => void;
  layerCount: number;
  basemapName: string;
  msg: { ok: boolean; text: string } | null;
  onClose: () => void;
  onSubmit: () => void;
}

export const SaveMapModal: React.FC<SaveMapModalProps> = ({
  saving,
  title,
  setTitle,
  desc,
  setDesc,
  layerCount,
  basemapName,
  msg,
  onClose,
  onSubmit
}) => {
  return (
    <div className="save-map-overlay" onClick={() => !saving && onClose()}>
      <div className="save-map-modal" onClick={(e) => e.stopPropagation()}>
        <div className="save-map-header">
          <h3>{tx('Simpan Peta sebagai Aset', 'Save Map as Item')}</h3>
          <button className="save-map-close" onClick={() => !saving && onClose()} disabled={saving}>
            &times;
          </button>
        </div>
        <div className="save-map-body">
          <label className="save-map-field">
            <span>{tx('Judul Peta', 'Map Title')}</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={tx('Contoh: Peta Sebaran IKN', 'e.g. IKN Distribution Map')}
              autoFocus
              disabled={saving}
            />
          </label>
          <label className="save-map-field">
            <span>{tx('Deskripsi (opsional)', 'Description (optional)')}</span>
            <textarea
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder={tx('Deskripsi singkat peta', 'Short map description')}
              rows={3}
              disabled={saving}
            />
          </label>
          <div className="save-map-summary">
            {tx('{n} layer ditambahkan · {b}', '{n} layers added · {b}', { n: layerCount, b: basemapName })}
          </div>
          {msg && <div className={`save-map-msg ${msg.ok ? 'ok' : 'err'}`}>{msg.text}</div>}
        </div>
        <div className="save-map-footer">
          <button className="save-map-btn cancel" onClick={() => !saving && onClose()} disabled={saving}>
            {tx('Batal', 'Cancel')}
          </button>
          <button
            className="save-map-btn confirm"
            onClick={onSubmit}
            disabled={saving || !title.trim()}
          >
            {saving ? tx('Menyimpan…', 'Saving…') : tx('Simpan Peta', 'Save Map')}
          </button>
        </div>
      </div>
    </div>
  );
};
