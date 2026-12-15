// Upload a GeoTIFF as a hosted raster. The API converts it to a COG in EPSG:3857 in the background.

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { createAsset, processRaster, uploadAssetFile } from '../../services/api/assets';
import { PageHeader } from '../../components/ui';
import { errMsg } from '../../components/asset/AssetPanels';
import { tx } from '../../i18n';
import '../../components/datasource/datasource.css';

export function AddRasterAssetPage() {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [crs, setCrs] = useState('');
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    if (!file) return;
    setErr(null);
    setPct(0);
    try {
      const asset = await createAsset({ title: title.trim() || file.name.replace(/\.[^.]+$/, ''), type: 'raster' });
      await uploadAssetFile(asset.id, file, setPct);
      await processRaster(asset.id, crs);
      navigate(`/workspace/item/${asset.id}`);
    } catch (e) {
      setErr(errMsg(e));
      setPct(null);
    }
  }

  return (
    <div className="page-add-asset ds-page">
      <button className="gh-btn ghost small" onClick={() => navigate(-1)}>
        <ArrowLeft size={14} strokeWidth={1.75} /> {tx('Kembali', 'Back')}
      </button>
      <PageHeader
        title={tx('Raster baru', 'New raster')}
        subtitle={tx(
          'Unggah GeoTIFF (orthophoto, DEM). Berkas diubah menjadi Cloud Optimized GeoTIFF dalam EPSG:3857 dan bisa dipakai sebagai layer di Map Studio.',
          'Upload a GeoTIFF (orthophoto, DEM). It is converted to a Cloud Optimized GeoTIFF in EPSG:3857 and can be used as a layer in Map Studio.'
        )}
      />
      {err && <div className="gh-alert err">{err}</div>}
      <div className="ds-card ds-form">
        <label>
          <span>{tx('Berkas GeoTIFF', 'GeoTIFF file')} *</span>
          <input type="file" accept=".tif,.tiff,image/tiff" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <label>
          <span>{tx('Nama', 'Name')}</span>
          <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder={file?.name ?? ''} />
        </label>
        <label>
          <span>{tx('CRS sumber (jika berkas tidak menyebutkannya)', 'Source CRS (when the file declares none)')}</span>
          <input value={crs} onChange={(e) => setCrs(e.target.value)} placeholder="EPSG:32748" />
        </label>
        <button className="gh-btn" disabled={!file || pct !== null} onClick={() => void save()}>
          {pct === null ? tx('Unggah dan proses', 'Upload and process') : tx('Mengunggah… {p}%', 'Uploading… {p}%', { p: pct })}
        </button>
      </div>
    </div>
  );
}
