"""HISTORICAL_ONE_OFF_SCRIPT: synthetic public-API chart writer; refuses overwrite.
No product code, native Office, external links, or direct chart XML authoring.
"""
from pathlib import Path
from datetime import datetime
import hashlib
import json
import platform
import sys
import zipfile
import xml.etree.ElementTree as ET
import openpyxl
from openpyxl.chart import BarChart3D, LineChart3D, AreaChart3D, PieChart3D, SurfaceChart, SurfaceChart3D, Reference
from openpyxl.chart.data_source import NumData, NumVal, StrData, StrVal, StrRef, AxDataSource

ROOT = Path(__file__).resolve().parent
TARGET = ROOT / 'advanced-3d.xlsx'
MANIFEST = ROOT / 'manifest.json'
VERIFY_EXISTING = sys.argv[1:] == ['--verify-existing']
if MANIFEST.exists() or (TARGET.exists() and not VERIFY_EXISTING):
    raise SystemExit('Frozen one-off artifact: refusing rerun/overwrite.')
CATEGORIES = list('ABCD')
FIRST = [10, 20, 30, 40]
SECOND = [8, 16, 12, 24]
NEGATIVE = [-10, 20, -30, 40]
VIEWS = {
    'default': dict(rotX=15, rotY=20, rAngAx=True),
    'zero': dict(rotX=0, rotY=0, rAngAx=True),
    'reverse': dict(rotX=25, rotY=180, rAngAx=True),
    'perspective': dict(rotX=35, rotY=45, rAngAx=False, perspective=30, hPercent=150, depthPercent=200),
    'flat_surface': dict(rotX=90, rotY=0, rAngAx=False, perspective=0),
}
# name, class, chart settings, view, negative values
CASES = [
    ('bar_horizontal', BarChart3D, dict(type='bar', grouping='clustered', shape='box'), 'default', False),
    ('bar_horizontal_stacked', BarChart3D, dict(type='bar', grouping='stacked', shape='box'), 'default', False),
    ('bar_horizontal_percent', BarChart3D, dict(type='bar', grouping='percentStacked', shape='box'), 'default', False),
    ('column_stacked', BarChart3D, dict(type='col', grouping='stacked', shape='box'), 'default', False),
    ('column_percent', BarChart3D, dict(type='col', grouping='percentStacked', shape='box'), 'default', False),
    ('column_depth_standard', BarChart3D, dict(type='col', grouping='standard', shape='box'), 'default', False),
    ('column_cylinder', BarChart3D, dict(type='col', grouping='clustered', shape='cylinder'), 'default', False),
    ('column_cone', BarChart3D, dict(type='col', grouping='clustered', shape='cone'), 'default', False),
    ('column_pyramid', BarChart3D, dict(type='col', grouping='clustered', shape='pyramid'), 'default', False),
    ('column_view_zero', BarChart3D, dict(type='col', grouping='clustered', shape='box'), 'zero', False),
    ('column_view_180', BarChart3D, dict(type='col', grouping='clustered', shape='box'), 'reverse', False),
    ('column_perspective', BarChart3D, dict(type='col', grouping='clustered', shape='box'), 'perspective', False),
    ('column_negative_stacked', BarChart3D, dict(type='col', grouping='stacked', shape='box'), 'default', True),
    ('line_3d', LineChart3D, dict(grouping='standard'), None, False),
    ('area_3d', AreaChart3D, dict(grouping='standard'), None, False),
    ('area_3d_stacked', AreaChart3D, dict(grouping='stacked'), None, False),
    ('area_3d_percent', AreaChart3D, dict(grouping='percentStacked'), None, False),
    ('pie_3d', PieChart3D, {}, None, False),
    ('surface_3d_filled', SurfaceChart3D, dict(wireframe=False), 'perspective', False),
    ('surface_2d_filled', SurfaceChart, dict(wireframe=False), 'flat_surface', False),
    ('surface_2d_contour', SurfaceChart, dict(wireframe=True), 'flat_surface', False),
]

book = openpyxl.Workbook()
specs = []
for index, (name, cls, settings, view_name, negative) in enumerate(CASES):
    ws = book.active if index == 0 else book.create_sheet()
    ws.title = name
    rows = [['Category', 'Units A', 'Units B']] + [list(x) for x in zip(CATEGORIES, NEGATIVE if negative else FIRST, SECOND)]
    for row in rows:
        ws.append(row)
    chart = cls()
    for key, value in settings.items():
        setattr(chart, key, value)
    view = VIEWS[view_name] if view_name else None
    if view:
        for key, value in view.items():
            setattr(chart.view3D, key, value)
    max_col = 2 if cls is PieChart3D else 3
    chart.add_data(Reference(ws, min_col=2, max_col=max_col, min_row=1, max_row=5), titles_from_data=True)
    chart.set_categories(Reference(ws, min_col=1, min_row=2, max_row=5))
    series_oracle = []
    for col, ser in enumerate(chart.series, 2):
        values = [ws.cell(row, col).value for row in range(2, 6)]
        ser.val.numRef.numCache = NumData(formatCode='General', ptCount=4, pt=[NumVal(idx=i, v=v) for i, v in enumerate(values)])
        ser.cat = AxDataSource(strRef=StrRef(f=f"'{name}'!$A$2:$A$5", strCache=StrData(ptCount=4, pt=[StrVal(idx=i, v=v) for i, v in enumerate(CATEGORIES)])))
        ser.tx.strRef.strCache = StrData(ptCount=1, pt=[StrVal(idx=0, v=ws.cell(1, col).value)])
        series_oracle.append(dict(name=ws.cell(1,col).value, values=values, value_formula=ser.val.numRef.f, category_formula=ser.cat.strRef.f, name_formula=ser.tx.strRef.f))
    chart.title = name
    chart.width, chart.height = 19, 11
    ws.add_chart(chart, 'E2')
    specs.append(dict(sheet=name, chart_class=cls.__name__, xml_tag=chart.tagname, settings=settings, view3D=view, expected_rows=rows, categories=CATEGORIES, series=series_oracle))

# Exclusive creation ensures accidental later invocation cannot overwrite data.
if not VERIFY_EXISTING:
    with TARGET.open('xb') as output:
        book.save(output)
readback = openpyxl.load_workbook(TARGET)
assert readback.sheetnames == [spec['sheet'] for spec in specs]
checks = []
NS = {'c': 'http://schemas.openxmlformats.org/drawingml/2006/chart'}
with zipfile.ZipFile(TARGET) as archive:
    for i, spec in enumerate(specs, 1):
        ws = readback[spec['sheet']]
        assert list(map(list, ws.iter_rows(min_row=1,max_row=5,min_col=1,max_col=3,values_only=True))) == spec['expected_rows']
        assert len(ws._charts) == 1
        chart = ws._charts[0]
        model_view_discrepancies = []
        assert type(chart).__name__ == spec['chart_class']
        assert len(chart.series) == len(spec['series'])
        for key, value in spec['settings'].items():
            assert getattr(chart, key) == value, (spec['sheet'], key)
        if spec['view3D']:
            for key, value in spec['view3D'].items():
                actual = getattr(chart.view3D, key)
                if actual != value:
                    model_view_discrepancies.append(dict(attribute=key,expected=value,actual=actual))
        for ser, expected in zip(chart.series, spec['series']):
            assert ser.val.numRef.f == expected['value_formula']
            assert ser.cat.strRef.f == expected['category_formula']
            assert ser.tx.strRef.f == expected['name_formula']
            assert ser.val.numRef.numCache.ptCount == 4
            assert [p.idx for p in ser.val.numRef.numCache.pt] == list(range(4))
            assert [p.v for p in ser.val.numRef.numCache.pt] == expected['values']
            assert [p.v for p in ser.cat.strRef.strCache.pt] == CATEGORIES
            assert [p.v for p in ser.tx.strRef.strCache.pt] == [expected['name']]
        # Independent standard-library XML readback; XML is never authored here.
        root = ET.fromstring(archive.read(f'xl/charts/chart{i}.xml'))
        group = root.find('.//c:' + spec['xml_tag'], NS)
        assert group is not None
        for node, expected in zip(group.findall('c:ser', NS), spec['series']):
            assert [float(p.text) for p in node.findall('c:val/c:numRef/c:numCache/c:pt/c:v', NS)] == expected['values']
            assert [p.text for p in node.findall('c:cat/c:strRef/c:strCache/c:pt/c:v', NS)] == CATEGORIES
        for key, value in spec['settings'].items():
            tag = 'barDir' if key == 'type' else key
            expected_value = str(int(value)) if isinstance(value, bool) else str(value)
            assert group.find('c:' + tag, NS).attrib['val'] == expected_value
        if spec['view3D']:
            for key, value in spec['view3D'].items():
                assert float(root.find('.//c:view3D/c:' + key, NS).attrib['val']) == float(value)
        checks.append(dict(sheet=spec['sheet'], source_cells='PASS', caches_and_formula_references='PASS', public_model_readback='VIEW_DISCREPANCY' if model_view_discrepancies else 'PASS', model_view_discrepancies=model_view_discrepancies, serialized_xml_readback='PASS'))
manifest = dict(created_at=datetime.now().astimezone().isoformat(), frozen=True, source='Synthetic data only', tools=dict(python=platform.python_version(),openpyxl=openpyxl.__version__), oracle=specs, readback=checks,
    limitations=['Not generated or visually validated by native Microsoft Excel.', 'Same-library public-model readback plus standard-library XML verification, independent of product parser.', 'PieChart3D, LineChart3D and AreaChart3D lack public view3D model in openpyxl 3.1.5; generated without explicit view3D.', 'No coneToMax/pyramidToMax, 3D line stacked/percent, or 3D wireframe surface variants generated.', 'Caches authored with public openpyxl data models from matching source cells; no chart XML is authored.'],
    files=[dict(name=p.name,bytes=p.stat().st_size,sha256=hashlib.sha256(p.read_bytes()).hexdigest()) for p in [TARGET,Path(__file__)]])
with MANIFEST.open('x',encoding='utf-8') as output:
    json.dump(manifest,output,ensure_ascii=False,indent=2)
print(json.dumps(dict(verified_sheets=len(checks),files=manifest['files']),indent=2))
