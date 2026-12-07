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
from openpyxl.chart.axis import DisplayUnitsLabelList, DateAxis
from openpyxl.chart.marker import DataPoint
TARGET=ROOT/'axis-gallery.xlsx'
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
CASES=[
 ('signed_percent',BarChart3D,dict(grouping='percentStacked'),'default',True),
 ('cone_stack',BarChart3D,dict(grouping='stacked',shape='coneToMax'),'default',False),
 ('pyramid_stack',BarChart3D,dict(grouping='stacked',shape='pyramidToMax'),'default',False),
 ('point_color',BarChart3D,dict(grouping='clustered'),'default',False),
 ('surface_reverse',SurfaceChart3D,dict(wireframe=False),'default',False),
 ('contour_range',SurfaceChart,dict(wireframe=False),'flat_surface',False),
 ('units_cross',LineChart3D,{},'default',False),
 ('date_line',LineChart3D,{},'default',False),
 ('trend_error',LineChart3D,{},'default',False),
 ('area_and_line',AreaChart3D,{},'default',False)]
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
    if view and hasattr(chart, 'view3D'):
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
    if name=='point_color':
        point=DataPoint(idx=2);point.graphicalProperties.solidFill='e11d48';chart.series[0].data_points=[point]
    if name=='surface_reverse':chart.y_axis.scaling.orientation='maxMin'
    if name=='contour_range':chart.y_axis.scaling.min=12;chart.y_axis.scaling.max=32
    if name=='units_cross':
        chart.y_axis.dispUnits=DisplayUnitsLabelList(custUnit=10);chart.y_axis.crossesAt=20
    if name=='date_line':
        chart.x_axis=DateAxis(axId=10,crossAx=100)
        from openpyxl.chart.data_source import NumRef
        dates=[45658,45659,45665,45668]
        for j,d in enumerate(dates,2):ws.cell(j,1).value=d;ws.cell(j,1).number_format='yyyy-mm-dd'
        for ser in chart.series:
            ser.cat=AxDataSource(numRef=NumRef(f=f"'{name}'!$A$2:$A$5",numCache=NumData(ptCount=4,pt=[NumVal(idx=i,v=v) for i,v in enumerate(dates)])))
    if name=='trend_error':
        from openpyxl.chart.trendline import Trendline
        from openpyxl.chart.error_bar import ErrorBars
        chart.series[1].trendline=Trendline(trendlineType='linear')
        chart.series[1].errBars=ErrorBars(errDir='y',errValType='fixedVal',val=3)
    if name=='area_and_line':
        line=LineChart3D()
        line.series.append(chart.series.pop(0))
        chart+=line
    chart.title = name
    chart.width, chart.height = 19, 11
    ws.add_chart(chart, 'E2')
    specs.append(dict(sheet=name, chart_class=cls.__name__, xml_tag=chart.tagname, settings=settings, view3D=view, expected_rows=rows, categories=CATEGORIES, series=series_oracle))

with TARGET.open('xb') as output:book.save(output)
