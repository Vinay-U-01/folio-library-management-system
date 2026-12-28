import {zipSync,strToU8} from 'fflate';

export function csv(rows){
  return '\uFEFF'+rows.map(row=>row.map(value=>{
    let text=String(value??'');
    if(typeof value==='string'&&/^\s*[=+@-]/.test(text))text="'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n');
}
const xml=value=>String(value??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export function workbook(rows){
  const files={},main='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const add=(path,body)=>{files[path]=strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+body)};
  const link=(type,target)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/'+type+'" Target="'+target+'"/></Relationships>';
  add('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>');
  add('_rels/.rels',link('officeDocument','xl/workbook.xml'));
  add('xl/workbook.xml','<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><sheets><sheet name="Folio" sheetId="1" r:id="rId1"/></sheets></workbook>');
  add('xl/_rels/workbook.xml.rels',link('worksheet','worksheets/sheet1.xml'));
  const contents=rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((v,j)=>{
    const ref=String.fromCharCode(65+j)+(i+1);
    return '<c r="'+ref+'" '+(typeof v==='number'?'t="n"><v>'+v+'</v>':'t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is>')+'</c>';
  }).join('')+'</row>').join('');
  add('xl/worksheets/sheet1.xml','<worksheet xmlns="'+main+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="'+rows[0].length+'" width="24" customWidth="1"/></cols><sheetData>'+contents+'</sheetData><autoFilter ref="A1:'+String.fromCharCode(64+rows[0].length)+rows.length+'"/></worksheet>');
  return zipSync(files);
}

// Keep Unicode names and currency glyphs using the same fonts as the browser.
// Render at double resolution, repeat column headings and wrap long values.
export function pdf(rows,title,subtitle){
  const canvas=document.createElement('canvas');
  canvas.width=1684;canvas.height=1190;
  const ctx=canvas.getContext('2d'),pages=[],columns=rows[0].length,width=1584/columns;
  let y=0;
  function wrap(value){
    let line='';const out=[];
    for(const c of String(value??'')){
      if(ctx.measureText(line+c).width>width-20){out.push(line);line=''}
      line+=c;
    }
    return [...out,line];
  }
  function draw(row,header=false){
    ctx.font=(header?'bold ':'')+'20px Segoe UI, sans-serif';
    const cells=row.map(wrap),height=20+Math.max(...cells.map(c=>c.length))*26;
    if(y+height>1120){finish();start();ctx.font='20px Segoe UI, sans-serif'}
    ctx.fillStyle=header?'#203b32':'#f3f6f1';ctx.fillRect(50,y,1584,height-2);
    ctx.fillStyle=header?'white':'#203b32';
    cells.forEach((lines,i)=>lines.forEach((line,j)=>ctx.fillText(line,60+i*width,y+28+j*26)));
    y+=height;
  }
  function start(){
    ctx.fillStyle='white';ctx.fillRect(0,0,1684,1190);ctx.fillStyle='#203b32';
    ctx.font='bold 38px Georgia';ctx.fillText('Folio.   '+title,50,64,1580);
    ctx.font='21px Segoe UI, sans-serif';ctx.fillText(subtitle,50,105,1580);
    y=140;draw(rows[0],true);
  }
  function finish(){
    ctx.fillStyle='#203b32';ctx.font='18px Segoe UI, sans-serif';ctx.fillText('Page '+(pages.length+1),50,1154);
    pages.push(Uint8Array.from(atob(canvas.toDataURL('image/jpeg',0.92).split(',')[1]),c=>c.charCodeAt(0)));
  }
  start();for(const row of rows.slice(1))draw(row);finish();
  const parts=[],offsets=[0];let length=0;
  function add(x){const bytes=typeof x==='string'?strToU8(x):x;parts.push(bytes);length+=bytes.length}
  function object(body,stream){
    offsets.push(length);add((offsets.length-1)+' 0 obj\n<< '+body+(stream?' /Length '+stream.length:'')+' >>\n');
    if(stream){add('stream\n');add(stream);add('\nendstream\n')}
    add('endobj\n');
  }
  add('%PDF-1.4\n');object('/Type /Catalog /Pages 2 0 R');
  object('/Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(3+i*3)+' 0 R').join(' ')+']');
  pages.forEach((image,i)=>{
    const id=3+i*3;
    object('/Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /XObject << /Im '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R');
    object('/Type /XObject /Subtype /Image /Width 1684 /Height 1190 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',image);
    object('',strToU8('q 842 0 0 595 0 0 cm /Im Do Q'));
  });
  const xref=length;
  add('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  for(const offset of offsets.slice(1))add(String(offset).padStart(10,'0')+' 00000 n \n');
  add('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return new Blob(parts,{type:'application/pdf'});
}
export function download(format,rows,name,subtitle){
  const blob=format==='pdf'?pdf(rows,name,subtitle):format==='xlsx'?
    new Blob([workbook(rows)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}):
    new Blob([csv(rows)],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download='Folio-'+name+'.'+format;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
