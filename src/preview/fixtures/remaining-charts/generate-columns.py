from pathlib import Path
import openpyxl
from openpyxl.chart import LineChart3D, BarChart3D, BarChart, LineChart, Reference
from openpyxl.chart.data_source import NumData, NumVal, StrData, StrVal, StrRef, AxDataSource
ROOT = Path(__file__).resolve().parent
CATEGORIES = list('ABCD')
book = openpyxl.Workbook()
for index,name in enumerate(['dual_columns','shared_columns','line_first']):
    ws = book.active if index == 0 else book.create_sheet()
    ws.title = name
    cls = BarChart3D if index < 2 else BarChart
    ws.append(['Category','Volume','Rate'])
    for row in zip(CATEGORIES,[10,20,30,40] if index == 1 else [1000,2000,3000,4000],[8,16,12,24]):
        ws.append(row)
    chart = cls()
    chart.add_data(Reference(ws, min_col=2, max_col=3, min_row=1, max_row=5), titles_from_data=True)
    chart.set_categories(Reference(ws, min_col=1, min_row=2, max_row=5))
    for col, ser in enumerate(chart.series, 2):
        values = [ws.cell(row, col).value for row in range(2, 6)]
        ser.val.numRef.numCache = NumData(formatCode='General', ptCount=4, pt=[NumVal(idx=i, v=v) for i, v in enumerate(values)])
        ser.cat = AxDataSource(strRef=StrRef(f=f"'{name}'!$A$2:$A$5", strCache=StrData(ptCount=4, pt=[StrVal(idx=i, v=v) for i, v in enumerate(CATEGORIES)])))
        ser.tx.strRef.strCache = StrData(ptCount=1, pt=[StrVal(idx=0, v=ws.cell(1, col).value)])
    line = LineChart3D() if index < 2 else LineChart()
    line.x_axis.axPos = chart.x_axis.axPos = 'b'
    if index != 1:
        line.y_axis.axId = 200
        line.y_axis.axPos = 'r'
        line.y_axis.scaling.max = 40
    line.series.append(chart.series.pop())
    if index == 2:
        line += chart
        chart = line
    else:
        chart += line
    chart.title = name
    chart.width,chart.height=19,11
    ws.add_chart(chart,'E2')
with (ROOT/'columns.xlsx').open('xb') as output:
    book.save(output)
