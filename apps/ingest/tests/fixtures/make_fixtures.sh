#!/usr/bin/env bash
# Regenerates the geohub-ingest test fixtures. Dev only: needs a local GDAL (`ogr2ogr`) and
# Python 3 (for zipping). The generated files are committed, so tests never need GDAL.
#
#   OGR2OGR=/c/OSGeo4W/bin/ogr2ogr.exe PYTHON=python3 ./make_fixtures.sh
#
# OSGeo4W outside its shell also needs GDAL_DATA and PROJ_DATA set (C:/OSGeo4W/apps/gdal/share/gdal
# and C:/OSGeo4W/share/proj). The last step prints the first roads_utm vertex in EPSG:4326.
set -euo pipefail

OGR2OGR="${OGR2OGR:-ogr2ogr}"
PYTHON="${PYTHON:-python3}"
cd "$(dirname "$0")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Zips the named entries of the current directory into $1 (an absolute path).
zipit() {
  local out="$1"
  shift
  rm -f "$out"
  "$PYTHON" -m zipfile -c "$out" "$@"
}

here="$(pwd)"

# --- Shapefile of 3 lines in UTM 48S, with .prj and .cpg --------------------------------------
cat > "$work/roads.geojson" <<'EOF'
{"type":"FeatureCollection","features":[
{"type":"Feature","properties":{"nama":"Jalan Merdeka","lebar":7.5,"lajur":2},"geometry":{"type":"LineString","coordinates":[[700000,9320000],[700100,9320050],[700200,9320080]]}},
{"type":"Feature","properties":{"nama":"Jalan Sudirman","lebar":12.0,"lajur":4},"geometry":{"type":"LineString","coordinates":[[700300,9320100],[700400,9320200]]}},
{"type":"Feature","properties":{"nama":"Gang Mawar","lebar":2.5,"lajur":1},"geometry":{"type":"LineString","coordinates":[[700500,9320300],[700550,9320350],[700600,9320300]]}}
]}
EOF
mkdir -p "$work/roads"
"$OGR2OGR" -f "ESRI Shapefile" -a_srs EPSG:32748 -lco ENCODING=UTF-8 "$work/roads/roads.shp" "$work/roads.geojson"
(cd "$work/roads" && zipit "$here/roads_utm.zip" roads.shp roads.shx roads.dbf roads.prj roads.cpg)

# --- Two Shapefiles in one zip: a (points), b (polygons) -------------------------------------
cat > "$work/a.geojson" <<'EOF'
{"type":"FeatureCollection","features":[
{"type":"Feature","properties":{"nama":"Titik 1"},"geometry":{"type":"Point","coordinates":[106.8,-6.2]}},
{"type":"Feature","properties":{"nama":"Titik 2"},"geometry":{"type":"Point","coordinates":[106.81,-6.21]}}
]}
EOF
cat > "$work/b.geojson" <<'EOF'
{"type":"FeatureCollection","features":[
{"type":"Feature","properties":{"nama":"Blok A"},"geometry":{"type":"Polygon","coordinates":[[[106.8,-6.2],[106.81,-6.2],[106.81,-6.21],[106.8,-6.21],[106.8,-6.2]]]}}
]}
EOF
mkdir -p "$work/two"
"$OGR2OGR" -f "ESRI Shapefile" "$work/two/a.shp" "$work/a.geojson"
"$OGR2OGR" -f "ESRI Shapefile" "$work/two/b.shp" "$work/b.geojson"
(cd "$work/two" && zipit "$here/two_shp.zip" a.shp a.shx a.dbf a.prj b.shp b.shx b.dbf b.prj)

# --- GeoPackage with 2 layers ----------------------------------------------------------------
rm -f parcels.gpkg
"$OGR2OGR" --config OGR_SQLITE_PRAGMA page_size=1024 -f GPKG -dsco METADATA_TABLES=NO -lco SPATIAL_INDEX=NO -nln parcels parcels.gpkg "$work/b.geojson"
"$OGR2OGR" -f GPKG -update -lco SPATIAL_INDEX=NO -nln wells parcels.gpkg "$work/a.geojson"

# --- FileGDB (OpenFileGDB driver) with 1 polygon layer, zipped as a folder -------------------
"$OGR2OGR" -f OpenFileGDB -nln parcels "$work/parcels.gdb" "$work/b.geojson"
(cd "$work" && zipit "$here/parcels_gdb.zip" parcels.gdb)

# --- KML and KMZ: 2 points and 1 line in one layer --------------------------------------------
cat > "$work/places.geojson" <<'EOF'
{"type":"FeatureCollection","features":[
{"type":"Feature","properties":{"Name":"Monas"},"geometry":{"type":"Point","coordinates":[106.8271,-6.1754]}},
{"type":"Feature","properties":{"Name":"Istiqlal"},"geometry":{"type":"Point","coordinates":[106.8313,-6.1702]}},
{"type":"Feature","properties":{"Name":"Jalur"},"geometry":{"type":"LineString","coordinates":[[106.8271,-6.1754],[106.8313,-6.1702]]}}
]}
EOF
rm -f places.kml places.kmz
"$OGR2OGR" -f KML -nln places places.kml "$work/places.geojson"
"$OGR2OGR" -f LIBKML -nln places places.kmz "$work/places.geojson"

# --- CSV with X/Y columns and with a WKT column, and the X/Y table as XLSX --------------------
cat > points_xy.csv <<'EOF'
nama,lon,lat
Monas,106.8271,-6.1754
Istiqlal,106.8313,-6.1702
Katedral,106.8333,-6.1691
EOF
cat > points_wkt.csv <<'EOF'
nama,wkt
Monas,POINT (106.8271 -6.1754)
Istiqlal,POINT (106.8313 -6.1702)
Katedral,POINT (106.8333 -6.1691)
EOF
rm -f points.xlsx
"$OGR2OGR" -f XLSX -nln points points.xlsx points_xy.csv

# --- DXF of lines with no CRS (UTM 48S coordinates) ------------------------------------------
rm -f plan.dxf
"$OGR2OGR" -f DXF -select "" plan.dxf "$work/roads.geojson"

# --- A truncated zip ---------------------------------------------------------------------------
head -c 200 roads_utm.zip > corrupt.zip

# --- Mixed GeoJSON: point, line, polygon, multipolygon and a row without geometry -------------
cat > mixed.geojson <<'EOF'
{"type":"FeatureCollection","features":[
{"type":"Feature","properties":{"nama":"Titik","aktif":true},"geometry":{"type":"Point","coordinates":[106.8,-6.2]}},
{"type":"Feature","properties":{"nama":"Garis","aktif":false},"geometry":{"type":"LineString","coordinates":[[106.8,-6.2],[106.81,-6.21]]}},
{"type":"Feature","properties":{"nama":"Bidang","aktif":true},"geometry":{"type":"Polygon","coordinates":[[[106.8,-6.2],[106.81,-6.2],[106.81,-6.21],[106.8,-6.2]]]}},
{"type":"Feature","properties":{"nama":"Bidang ganda","aktif":true},"geometry":{"type":"MultiPolygon","coordinates":[[[[106.8,-6.2],[106.81,-6.2],[106.81,-6.21],[106.8,-6.2]]]]}},
{"type":"Feature","properties":{"nama":"Tanpa geometri","aktif":false},"geometry":null}
]}
EOF

# --- Two Shapefiles with the same stem in different folders of one zip ------------------------
mkdir -p "$work/dup/kota" "$work/dup/desa"
cp "$work/two"/a.* "$work/dup/kota/"
cp "$work/two"/b.shp "$work/dup/desa/a.shp"
cp "$work/two"/b.shx "$work/dup/desa/a.shx"
cp "$work/two"/b.dbf "$work/dup/desa/a.dbf"
cp "$work/two"/b.prj "$work/dup/desa/a.prj"
(cd "$work/dup" && zipit "$here/dup_stems.zip" kota desa)

# --- CSV with a WKT column and lon/lat columns that disagree (the WKT is chosen) --------------
cat > points_wkt_lonlat.csv <<'EOF'
nama,wkt,lon,lat
Monas,POINT (106.8271 -6.1754),110.1,-7.1
Istiqlal,POINT (106.8313 -6.1702),110.2,-7.2
EOF

# --- CSV with a row outside lon/lat range -----------------------------------------------------
cat > points_out_of_range.csv <<'EOF'
nama,lon,lat
Monas,106.8271,-6.1754
Salah,200,-6.17
Katedral,106.8333,-6.1691
EOF

# --- CSV with EWKT in UTM 48S: the SRID= prefix declares the CRS ------------------------------
cat > points_ewkt.csv <<'EOF'
nama,wkt
Utara,SRID=32748;POINT(700000 9320000)
Selatan,SRID=32748;POINT(701000 9319000)
EOF

# --- 3D points ----------------------------------------------------------------------------------
cat > points_3d.geojson <<'EOF'
{"type":"FeatureCollection","features":[
{"type":"Feature","properties":{"nama":"Puncak"},"geometry":{"type":"Point","coordinates":[106.8271,-6.1754,120.5]}},
{"type":"Feature","properties":{"nama":"Lembah"},"geometry":{"type":"Point","coordinates":[106.8313,-6.1702,15.0]}}
]}
EOF

# --- Shapefile with Windows-1252 text, no .cpg and no DBF language driver id ------------------
# "Jalan Kebon Jeruk – é": the en dash is not in Latin-1, so the text is Windows-1252 (its
# superset). ogr2ogr writes an ASCII placeholder of the same length, which is then patched.
cat > "$work/jalan.geojson" <<'EOF'
{"type":"FeatureCollection","features":[
{"type":"Feature","properties":{"nama":"Jalan Kebon Jeruk X Y"},"geometry":{"type":"Point","coordinates":[106.79,-6.19]}}
]}
EOF
mkdir -p "$work/jalan"
"$OGR2OGR" -f "ESRI Shapefile" -lco ENCODING="" "$work/jalan/jalan.shp" "$work/jalan.geojson"
rm -f "$work/jalan/jalan.cpg"
"$PYTHON" - "$work/jalan/jalan.dbf" <<'EOF'
import sys
path = sys.argv[1]
data = bytearray(open(path, "rb").read())
old = b"Jalan Kebon Jeruk X Y"
new = "Jalan Kebon Jeruk – é".encode("cp1252")
assert len(old) == len(new) and data.count(old) == 1
data = data.replace(old, new)
data[29] = 0  # no language driver id
open(path, "wb").write(bytes(data))
EOF
(cd "$work/jalan" && zipit "$here/latin1_nocpg.zip" jalan.shp jalan.shx jalan.dbf jalan.prj)

# The first roads_utm vertex in EPSG:4326 (hard-coded in tests/inspect.rs `sample_is_wgs84`).
"$OGR2OGR" -f GeoJSON -t_srs EPSG:4326 -lco COORDINATE_PRECISION=10 /vsistdout/ "$work/roads/roads.shp" | head -c 600
echo
