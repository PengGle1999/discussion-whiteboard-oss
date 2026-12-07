"""Schema-based synthetic map workbook, NOT Excel-generated geography.
Fictional adjoining rectangles verify entity joins, color values and persistence.
Uses a new XLSX ZIP, never changes an original or existing fixture.
"""
from pathlib import Path
from io import BytesIO
from zipfile import ZipFile, ZIP_DEFLATED
import math, json, hashlib
from openpyxl import Workbook
from openpyxl.chart import BarChart, Reference

root=Path(__file__).resolve().parent
target=root/'synthetic-map.xlsx'
if target.exists(): raise SystemExit('Refusing to overwrite fixture')
alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'
def encode(points):
    lat=lon=0; result=''
    for a,b in points:
        y,x=round(a*100000),round(b*100000)
        dy,dx=y-lat,x-lon;lat,lon=y,x
        u,v=(2*dy if dy>=0 else -2*dy-1),(2*dx if dx>=0 else -2*dx-1)
        n=(u+v)*(u+v+1)//2+u
        while True:
            n,r=divmod(n,32);result+=alphabet[r+(32 if n else 0)]
            if not n:break
    return result
def level(vs):return '<cx:lvl ptCount="%s">%s</cx:lvl>'%(len(vs),''.join('<cx:pt idx="%s">%s</cx:pt>'%(i,v) for i,v in enumerate(vs)))
def geo(identifier,points):
    return '<cx:geoDataEntityQueryResult><cx:geoDataEntityQuery entityId="%s" entityType="AdminDivision1"/><cx:geoData entityId="%s" entityName="Synthetic %s" west="%s" east="%s" south="%s" north="%s"><cx:geoPolygons><cx:geoPolygon polygonId="p-%s" numPoints="%s" pcaRings="%s"/></cx:geoPolygons></cx:geoData></cx:geoDataEntityQueryResult>'%(identifier,identifier,identifier,min(p[1] for p in points),max(p[1] for p in points),min(p[0] for p in points),max(p[0] for p in points),identifier,len(points),encode(points))
geometry=geo('east',[[0,2],[0,4],[2,4],[2,2],[0,2]])+geo('west',[[0,0],[0,2],[2,2],[2,0],[0,0]])
clear='<cx:clear><cx:geoDataEntityQueryResults>'+geometry+'</cx:geoDataEntityQueryResults></cx:clear>'
def chart(cache):
    return '<cx:chartSpace xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex"><cx:chartData><cx:data id="0"><cx:strDim type="cat">'+level(['Fictional West','Fictional East'])+'</cx:strDim><cx:strDim type="entityId">'+level(['west','east'])+'</cx:strDim><cx:numDim type="val">'+level([10,30])+'</cx:numDim></cx:data></cx:chartData><cx:chart><cx:plotArea><cx:plotAreaRegion><cx:series layoutId="regionMap"><cx:dataId val="0"/><cx:layoutPr><cx:geography projectionType="equirectangular"><cx:geoCache provider="Synthetic fixture">'+cache+'</cx:geoCache></cx:geography></cx:layoutPr></cx:series></cx:plotAreaRegion></cx:plotArea></cx:chart></cx:chartSpace>'
book=Workbook();book.remove(book.active)
for name in ['map_clear','map_binary_unsupported']:
    sheet=book.create_sheet(name)
    for row in [['Fictional region','Value'],['Fictional West',10],['Fictional East',30]]:sheet.append(row)
    c=BarChart();c.add_data(Reference(sheet,min_col=2,min_row=1,max_row=3),titles_from_data=True);c.set_categories(Reference(sheet,min_col=1,min_row=2,max_row=3));sheet.add_chart(c,'D2')
source=BytesIO();book.save(source);output=BytesIO()
with ZipFile(source) as z,ZipFile(output,'w',ZIP_DEFLATED) as dest:
    for name in z.namelist():
        b=z.read(name)
        if name=='xl/charts/chart1.xml':b=chart(clear).encode()
        if name=='xl/charts/chart2.xml':b=chart('<cx:binary>AA==</cx:binary>').encode()
        if name=='[Content_Types].xml':b=b.replace(b'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',b'application/vnd.ms-office.chartex+xml')
        if name.startswith('xl/drawings/') and name.endswith('.xml'):
            b=b.replace(b'http://schemas.openxmlformats.org/drawingml/2006/chart',b'http://schemas.microsoft.com/office/drawing/2014/chartex')
        dest.writestr(name,b)
target.write_bytes(output.getvalue())
(root/'map-manifest.json').write_text(json.dumps({'source':'Manually authored chartEx XML in openpyxl XLSX packaging; fictional geometry only','sha256':hashlib.sha256(output.getvalue()).hexdigest(),'expected':{'map_clear':{'west':10,'east':30,'rings':2},'map_binary_unsupported':'explicit unsupported notice, original retained'}},indent=2)+'\n',encoding='utf-8')
print(target)
