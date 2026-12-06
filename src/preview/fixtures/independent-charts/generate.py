"""Synthetic independent-writer acceptance artifacts; refuses rerun/overwrite.
No product parser or direct XML authoring. Frozen after successful manifest.
"""
from pathlib import Path
from datetime import datetime
import hashlib
import json
import platform
import openpyxl
import xlsxwriter
from openpyxl.chart import BarChart3D, SurfaceChart3D, Reference
from openpyxl.chart.pie_chart import ProjectedPieChart, CustomSplit
from openpyxl.chart.data_source import NumData, NumVal, StrData, StrVal, StrRef, AxDataSource
from openpyxl.styles import Font, PatternFill

ROOT = Path(__file__).resolve().parent
FILES = ['xlsxwriter-traditional.xlsx', 'openpyxl-projected-and-3d.xlsx', 'manifest.json']
if any((ROOT / name).exists() for name in FILES):
    raise SystemExit('Frozen one-off artifacts: refusing to overwrite or rerun.')

CATS = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon']
VALUES = [40, 25, 20, 10, 5]
SECOND = [12, 18, 9, 24, 15]
RATE = [0.12, 0.18, 0.09, 0.24, 0.15]
specs = []

def traditional():
    path = ROOT / FILES[0]
    book = xlsxwriter.Workbook(path)
    header = book.add_format({'bold': True, 'bg_color': '#E7E6E6', 'font_name': 'Helvetica Neue'})
    for kind, subtype in [('column','clustered'),('bar','stacked'),('line',None),('area',None),('pie',None),('doughnut',None),('radar',None),('scatter','straight_with_markers'),('dual_axis',None)]:
        ws = book.add_worksheet(kind)
        rows = [['Category','Units A','Units B','Rate','X']] + [[c,a,b,r,i+1] for i,(c,a,b,r) in enumerate(zip(CATS,VALUES,SECOND,RATE))]
        for r,row in enumerate(rows):
            ws.write_row(r,0,row,header if r == 0 else None)
        ws.set_column('A:A',16)
        ws.set_column('B:E',12)
        ws.set_column('D:D',12,book.add_format({'num_format':'0%'}))
        opts = {'type': 'column' if kind == 'dual_axis' else kind}
        if subtype: opts['subtype'] = subtype
        chart = book.add_chart(opts)
        columns = [1] if kind in ('pie','doughnut','dual_axis') else [1,2]
        for col in columns:
            chart.add_series({'name':[kind,0,col], 'categories':[kind,1,4 if kind=='scatter' else 0,5,4 if kind=='scatter' else 0], 'values':[kind,1,col,5,col]})
        if kind == 'dual_axis':
            line = book.add_chart({'type':'line'})
            line.add_series({'name':[kind,0,3], 'categories':[kind,1,0,5,0], 'values':[kind,1,3,5,3], 'y2_axis':True})
            chart.combine(line)
            chart.set_y_axis({'name':'Units', 'min':0, 'max':50})
            chart.set_y2_axis({'name':'Rate', 'min':0, 'max':0.3, 'num_format':'0%'})
        chart.set_title({'name':kind.replace('_',' ').title()})
        chart.set_size({'width':720,'height':420})
        ws.insert_chart('G2',chart)
        specs.append({'file':path.name,'sheet':kind,'chart':kind,'subtype':subtype,'chart_objects':1,'chart_groups':2 if kind=='dual_axis' else 1,'expected_rows':rows,'primary_sum':100,'secondary_sum':78,'secondary_axis':{'values':RATE,'min':0,'max':0.3} if kind=='dual_axis' else None})
    book.close()

def cache_chart(chart, ws, value_columns):
    for ser,col in zip(chart.series,value_columns):
        values = [ws.cell(row,col).value for row in range(2,7)]
        ser.val.numRef.numCache = NumData(formatCode='General',ptCount=5,pt=[NumVal(idx=i,v=v) for i,v in enumerate(values)])
        ser.cat = AxDataSource(strRef=StrRef(f=f"'{ws.title}'!$A$2:$A$6",strCache=StrData(ptCount=5,pt=[StrVal(idx=i,v=v) for i,v in enumerate(CATS)])))
        if ser.tx and ser.tx.strRef:
            ser.tx.strRef.strCache = StrData(ptCount=1,pt=[StrVal(idx=0,v=ws.cell(1,col).value)])

def advanced():
    book = openpyxl.Workbook()
    book.active.title = 'pie_custom'
    for name in ['pie_custom','bar_custom','bar3d_default','surface3d_default','bar3d_explicit','surface3d_explicit']:
        ws = book[name] if name in book.sheetnames else book.create_sheet(name)
        rows = [['Category','Units A','Units B']] + [[c,a,b] for c,a,b in zip(CATS,VALUES,SECOND)]
        for row in rows: ws.append(row)
        for cell in ws[1]:
            cell.font = Font(name='Helvetica Neue',bold=True,size=10)
            cell.fill = PatternFill('solid',fgColor='E7E6E6')
        ws.column_dimensions['A'].width=16
        for col in ['B','C']: ws.column_dimensions[col].width=12
        projected = name.endswith('_custom')
        if projected:
            chart = ProjectedPieChart()
            chart.type = 'pie' if name.startswith('pie') else 'bar'
            chart.splitType = 'cust'
            chart.custSplit = CustomSplit(secondPiePt=[3,4])
            chart.secondPieSize = 75
        elif name.startswith('bar3d'):
            chart = BarChart3D()
            chart.grouping = 'clustered'
            chart.shape = 'box'
        else:
            chart = SurfaceChart3D()
            chart.wireframe = True
        if name.endswith('_explicit'):
            chart.view3D.rotX = 15
            chart.view3D.rotY = 20
            chart.view3D.rAngAx = True
        max_col = 2 if projected else 3
        chart.add_data(Reference(ws,min_col=2,max_col=max_col,min_row=1,max_row=6),titles_from_data=True)
        chart.set_categories(Reference(ws,min_col=1,min_row=2,max_row=6))
        cache_chart(chart,ws,range(2,max_col+1))
        chart.title = name.replace('_',' ')
        chart.width,chart.height = 19,11
        ws.add_chart(chart,'E2')
        spec = {'file':FILES[1],'sheet':name,'chart':type(chart).__name__,'chart_objects':1,'expected_rows':rows,'primary_sum':100,'secondary_sum':78 if not projected else None}
        if projected:
            spec.update({'split_type':'cust','second_plot_indices_zero_based':[3,4],'second_plot_categories':['Delta','Epsilon'],'second_plot_values':[10,5],'main_plot_values':[40,25,20,15],'second_plot_sum':15})
        else:
            spec.update({'view3D':{'rotX':chart.view3D.rotX,'rotY':chart.view3D.rotY,'rAngAx':chart.view3D.rAngAx},'view_source':'explicit' if name.endswith('_explicit') else 'openpyxl defaults','shape':'box' if name.startswith('bar3d') else None,'wireframe':True if name.startswith('surface') else None})
        specs.append(spec)
    book.save(ROOT / FILES[1])

traditional()
advanced()
checks = []
for filename in FILES[:2]:
    wb = openpyxl.load_workbook(ROOT / filename, data_only=False)
    expected = [s for s in specs if s['file']==filename]
    assert wb.sheetnames == [s['sheet'] for s in expected]
    for spec in expected:
        ws = wb[spec['sheet']]
        actual = [list(row) for row in ws.iter_rows(min_row=1,max_row=6,min_col=1,max_col=len(spec['expected_rows'][0]),values_only=True)]
        assert actual == spec['expected_rows'], spec['sheet']
        assert len(ws._charts) == spec['chart_objects'], spec['sheet']
        chart = ws._charts[0]
        if filename == FILES[1]:
            for idx,ser in enumerate(chart.series):
                assert [p.v for p in ser.val.numRef.numCache.pt] == (VALUES if idx==0 else SECOND)
                assert [p.v for p in ser.cat.strRef.strCache.pt] == CATS
            if 'split_type' in spec:
                assert list(chart.custSplit.secondPiePt)==[3,4]
            else:
                assert chart.view3D.rotX==15 and chart.view3D.rotY==20 and chart.view3D.rAngAx is True
                if spec['shape']: assert chart.shape=='box' and chart.grouping=='clustered'
                if spec['wireframe']: assert chart.wireframe is True
        else:
            assert len(chart._charts)==spec['chart_groups']
        checks.append({'file':filename,'sheet':ws.title,'cells':'PASS','chart_count':'PASS','advanced_cache_and_attributes':'PASS' if filename==FILES[1] else 'not checked'})
manifest = {'created_at':datetime.now().astimezone().isoformat(),'frozen':True,'purpose':'Synthetic independent writer XLSX chart acceptance; no user documents','tools':{'python':platform.python_version(),'xlsxwriter':xlsxwriter.__version__,'openpyxl':openpyxl.__version__},'limitations':['Neither workbook was generated by Microsoft Excel.','No Excel native open/save, repair-dialog, screenshot or visual acceptance performed.','openpyxl chart caches explicitly populated using public model APIs from matching worksheet values.','XlsxWriter supplies its own chart caches.','No product parser used to author or verify these files.','openpyxl readback is independent for XlsxWriter output, same-library structural verification for openpyxl output.','Default and explicit 3D views serialize equivalent rotX=15, rotY=20, rAngAx=true.','No formulas or external links; all values are synthetic.'],'files':[{'name':name,'bytes':(ROOT/name).stat().st_size,'sha256':hashlib.sha256((ROOT/name).read_bytes()).hexdigest()} for name in FILES[:2]+['generate.py']],'oracle':specs,'readback':checks}
with (ROOT/'manifest.json').open('x',encoding='utf-8') as f:
    json.dump(manifest,f,ensure_ascii=False,indent=2)
print(json.dumps({'files':manifest['files'],'verified_sheets':len(checks),'chart_objects':len(checks),'chart_groups':len(checks)+1},indent=2))
