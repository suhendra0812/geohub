import React from 'react';
import { BasemapOption } from '../../types/geoportal';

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
          <h3>Simpan Peta sebagai Aset</h3>
          <button className="save-map-close" onClick={() => !saving && onClose()} disabled={saving}>
            &times;
          </button>
        </div>
        <div className="save-map-body">
          <label className="save-map-field">
            <span>Judul Peta</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: Peta Sebaran IKN"
              autoFocus
              disabled={saving}
            />
          </label>
          <label className="save-map-field">
            <span>Deskripsi (opsional)</span>
            <textarea
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="Deskripsi singkat peta"
              rows={3}
              disabled={saving}
            />
          </label>
          <div className="save-map-summary">
            {layerCount} layer ditambahkan · {basemapName}
          </div>
          {msg && <div className={`save-map-msg ${msg.ok ? 'ok' : 'err'}`}>{msg.text}</div>}
        </div>
        <div className="save-map-footer">
          <button className="save-map-btn cancel" onClick={() => !saving && onClose()} disabled={saving}>
            Batal
          </button>
          <button
            className="save-map-btn confirm"
            onClick={onSubmit}
            disabled={saving || !title.trim()}
          >
            {saving ? 'Menyimpan…' : 'Simpan Peta'}
          </button>
        </div>
      </div>
    </div>
  );
};
