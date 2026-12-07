from pathlib import Path
import openpyxl
from openpyxl.chart import LineChart3D, AreaChart3D, Reference
from openpyxl.chart.data_source import NumData, NumVal, StrData, StrVal, StrRef, AxDataSource
ROOT = Path(__file__).resolve().parent
from openpyxl.chart.axis import DateAxis
CATEGORIES = list('ABCD')
from openpyxl.chart.trendline import Trendline
from openpyxl.chart.error_bar import ErrorBars
from openpyxl.chart.data_source import NumRef, NumDataSource
from openpyxl.utils.datetime import to_excel
from datetime import datetime

book = openpyxl.Workbook()
for index,name in enumerate(['dual_axis','months','years','exp','log','power','poly','movingAvg','asymmetric']):
    ws = book.active if index == 0 else book.create_sheet()
    ws.title = name
    cls = AreaChart3D if index == 0 else LineChart3D
    ws.append(['Category','Volume','Rate'])
    for row in zip(CATEGORIES,[10,20,30,40] if index else [1000,2000,3000,4000],[8,16,12,24]):
        ws.append(row)
    chart = cls()
    chart.add_data(Reference(ws, min_col=2, max_col=3, min_row=1, max_row=5), titles_from_data=True)
    chart.set_categories(Reference(ws, min_col=1, min_row=2, max_row=5))
    for col, ser in enumerate(chart.series, 2):
        values = [ws.cell(row, col).value for row in range(2, 6)]
        ser.val.numRef.numCache = NumData(formatCode='General', ptCount=4, pt=[NumVal(idx=i, v=v) for i, v in enumerate(values)])
        ser.cat = AxDataSource(strRef=StrRef(f=f"'{name}'!$A$2:$A$5", strCache=StrData(ptCount=4, pt=[StrVal(idx=i, v=v) for i, v in enumerate(CATEGORIES)])))
        ser.tx.strRef.strCache = StrData(ptCount=1, pt=[StrVal(idx=0, v=ws.cell(1, col).value)])
    if name == 'dual_axis':
        line = LineChart3D()
        line.y_axis.axId = 200
        line.y_axis.axPos = 'r'
        line.y_axis.scaling.max = 40
        line.series.append(chart.series.pop())
        chart += line
    elif name in ('months','years'):
        chart.x_axis = DateAxis(axId=10,crossAx=100,baseTimeUnit=name,majorTimeUnit=name,majorUnit=1)
        dates = [to_excel(datetime(2023 + (i if name=='years' else 0),1+(i if name=='months' else 0),1)) for i in (0,1,3,5)]
        for j,d in enumerate(dates,2):
            ws.cell(j,1).value=d
            ws.cell(j,1).number_format='yyyy-mm-dd'
        for ser in chart.series:
            ser.cat=AxDataSource(numRef=NumRef(f=f"'{name}'!$A$2:$A$5",numCache=NumData(ptCount=4,pt=[NumVal(idx=i,v=v) for i,v in enumerate(dates)])))
    elif name == 'asymmetric':
        def errors(vals):
            return NumDataSource(numLit=NumData(ptCount=4,pt=[NumVal(idx=i,v=v) for i,v in enumerate(vals)]))
        chart.series[1].errBars = ErrorBars(errDir='y',errValType='cust',plus=errors([8,3,12,6]),minus=errors([2,9,1,12]))
    else:
        chart.series[1].trendline = Trendline(trendlineType=name,order=2 if name=='poly' else None,period=2 if name=='movingAvg' else None)
    chart.title=name
    chart.width,chart.height=19,11
    ws.add_chart(chart,'E2')
with (ROOT/'overlays.xlsx').open('xb') as output:
    book.save(output)
