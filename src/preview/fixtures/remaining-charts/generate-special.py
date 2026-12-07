"""One-off synthetic workbook generation; refuses overwrite. No external resources."""
from pathlib import Path
from io import BytesIO
from zipfile import ZipFile,ZIP_DEFLATED
import base64,zlib,re,json,hashlib
from openpyxl import Workbook,load_workbook
from openpyxl.chart import BarChart3D,LineChart3D,PieChart3D,Reference
from openpyxl.chart.data_source import NumData,NumVal,StrData,StrVal,StrRef,AxDataSource
from openpyxl.chart.marker import DataPoint
root=Path(__file__).resolve().parent
out=root/'special-3d.xlsx'
if out.exists() or (root/'binary-map.xlsx').exists():raise SystemExit('Refusing overwrite')
w=Workbook();w.remove(w.active)
names=['exploded_pie','reversed_bounded_bars','logarithmic_line','reversed_categories']
for name in names:
 s=w.create_sheet(name)
 for row in [['Category','Values'],['A',1],['B',10],['C',100],['D',40]]:s.append(row)
 c=PieChart3D() if name=='exploded_pie' else LineChart3D() if name=='logarithmic_line' else BarChart3D()
 c.add_data(Reference(s,min_col=2,min_row=1,max_row=5),titles_from_data=True);c.set_categories(Reference(s,min_col=1,min_row=2,max_row=5))
 for series in c.series:
  series.val.numRef.numCache=NumData(ptCount=4,pt=[NumVal(idx=i,v=v) for i,v in enumerate([1,10,100,40])])
  series.cat=AxDataSource(strRef=StrRef(f=f"'{name}'!$A$2:$A$5",strCache=StrData(ptCount=4,pt=[StrVal(idx=i,v=v) for i,v in enumerate('ABCD')])))
  series.tx.strRef.strCache=StrData(ptCount=1,pt=[StrVal(idx=0,v='Values')])
 if name=='exploded_pie':
  c.series[0].explosion=15;p=DataPoint(idx=1,explosion=45);p.graphicalProperties.solidFill='ff0000';c.series[0].data_points=[p]
 if name=='reversed_bounded_bars':c.y_axis.scaling.min=5;c.y_axis.scaling.max=50;c.y_axis.scaling.orientation='maxMin'
 if name=='logarithmic_line':c.y_axis.scaling.logBase=10
 if name=='reversed_categories':c.x_axis.scaling.orientation='maxMin'
 c.title=name;c.width=19;c.height=11;s.add_chart(c,'D2')
with out.open('xb') as f:w.save(f)
assert load_workbook(out).sheetnames==names
# Preserve existing clear-cache package; only substitute independently compressed XML.
source=root/'synthetic-map.xlsx';target=root/'binary-map.xlsx'
with ZipFile(source) as z,ZipFile(target,'x',ZIP_DEFLATED) as dest:
 for n in z.namelist():
  b=z.read(n)
  if n=='xl/charts/chart1.xml':
   text=b.decode();clear=re.search(r'<cx:clear>[\s\S]*?</cx:clear>',text).group().replace('<cx:clear>','<cx:clear xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex">').replace('pcaRings="','pcaRings="1,')
   compressor=zlib.compressobj(wbits=-15);raw=compressor.compress(clear.encode())+compressor.flush(zlib.Z_SYNC_FLUSH)
   b=re.sub(r'<cx:clear>[\s\S]*?</cx:clear>','<cx:binary>'+base64.b64encode(raw).decode()+'</cx:binary>',text).encode()
  dest.writestr(n,b)
manifest={'source':'openpyxl public API for special-3d; schema-based fictional map with Python raw DEFLATE sync flush','sheets':names,'expected_values':[1,10,100,40],'files':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in [out,target]}}
(root/'special-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
print(manifest)
