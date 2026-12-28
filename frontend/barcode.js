// ISBN punctuation varies between catalog entries and physical labels.
const clean=value=>String(value).trim().replace(/[\s-]/g,'').toUpperCase();
export function matchBook(books,value){
  const code=clean(value);
  const matches=books.filter(book=>clean(book.isbn)===code);
  if(matches.length!==1)throw Error(matches.length?'Several titles match. Choose the book manually.':'No matching ISBN in this catalog.');
  return matches[0];
}

// Local EAN-13 fallback for browsers without the native BarcodeDetector.
const left=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const invert=s=>s.replace(/[01]/g,x=>x==='1'?'0':'1');
const right=left.map(invert),even=right.map(s=>[...s].reverse().join(''));
const parity=['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
function decode(bits){
  if(bits.slice(0,3)!=='101'||bits.slice(45,50)!=='01010'||bits.slice(92)!=='101')return;
  let pattern='',digits='';
  for(let i=3;i<45;i+=7){
    const part=bits.slice(i,i+7),n=left.indexOf(part);
    pattern+=n>=0?'L':'G';
    digits+=n>=0?n:even.indexOf(part);
  }
  for(let i=50;i<92;i+=7)digits+=right.indexOf(bits.slice(i,i+7));
  const code=parity.indexOf(pattern)+digits;
  if(code.length===13&&[...code].reduce((s,n,i)=>s+Number(n)*(i%2?3:1),0)%10===0)return code;
}
export function readLine(pixels){
  let min=255,max=0;
  for(const x of pixels){min=Math.min(min,x);max=Math.max(max,x)}
  if(max-min<55)return;
  const changes=[],threshold=(min+max)/2;
  let dark=false;
  for(let i=0;i<pixels.length;i++){
    if((pixels[i]<threshold)!==dark){changes.push(i);dark=!dark}
  }
  // A complete EAN-13 has 59 alternating bars/spaces and 95 modules.
  for(let start=0;start+59<changes.length;start+=2){
    const width=(changes[start+59]-changes[start])/95;
    if(width<1.2)continue;
    let bits='';
    for(let i=0;i<95;i++)bits+=pixels[Math.floor(changes[start]+(i+0.5)*width)]<threshold?'1':'0';
    const code=decode(bits)||decode([...bits].reverse().join(''));
    if(code)return code;
  }
}
function scanImage(video,canvas){
  if(!video.videoWidth)return;
  canvas.width=Math.min(1440,video.videoWidth);canvas.height=60;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(video,0,video.videoHeight/2-30,video.videoWidth,60,0,0,canvas.width,60);
  const rgba=ctx.getImageData(0,0,canvas.width,60).data;
  for(let y=0;y<60;y+=6){
    const code=readLine(Uint8Array.from({length:canvas.width},(_,x)=>rgba[(y*canvas.width+x)*4+1]));
    if(code)return code;
  }
}

const scanner=document.createElement('dialog');
scanner.setAttribute('aria-label','Scan barcode');
document.body.append(scanner);
let stream,timer,version=0;
function stop(){
  version++;clearTimeout(timer);
  stream?.getTracks().forEach(track=>track.stop());
  stream=null;
  const video=scanner.querySelector('video');
  if(video){video.srcObject=null;video.hidden=true}
}
scanner.onclose=stop;
window.addEventListener('pagehide',stop);
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
export function scan(accept){
  stop();
  scanner.innerHTML='<form><div class="dialogtop"><h2>Scan barcode</h2><button type="button" aria-label="Close">×</button></div><p>Scan with a USB reader, type the code, or use the camera. Keep the barcode horizontal.</p><label class="mf">ISBN or barcode<input autofocus required maxlength="200" autocomplete="off"></label><video hidden muted playsinline></video><p class="error" role="status"></p><div class="formactions"><button type="button">Use camera</button><button class="primary">Use code</button></div></form>';
  const form=scanner.querySelector('form'),video=form.querySelector('video'),input=form.querySelector('input'),message=form.querySelector('p.error');
  const [close,camera]=form.querySelectorAll('button[type=button]');
  close.onclick=()=>scanner.close();
  function submit(value){
    stop();input.value=value;
    try{
      if(!clean(value))throw Error('Scan or enter a code.');
      accept(value.trim());scanner.close();
    }catch(e){message.textContent=e.message;input.select()}
  }
  form.onsubmit=e=>{e.preventDefault();submit(input.value)};
  camera.onclick=async()=>{
    stop();
    const token=version;
    message.textContent='Waiting for camera access…';
    try{
      const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280}},audio:false});
      if(token!==version||!scanner.open){media.getTracks().forEach(t=>t.stop());return}
      stream=media;video.srcObject=stream;video.hidden=false;await video.play();
      let detector;
      try{detector=new BarcodeDetector()}catch{}
      const canvas=document.createElement('canvas');
      message.textContent=detector?'Center the barcode in the frame.':'Center an ISBN-13 barcode in the frame.';
      async function frame(){
        if(token!==version)return;
        let value;
        try{if(detector)value=(await detector.detect(video))[0]?.rawValue}catch{detector=null}
        if(token!==version)return;
        if(!value)value=scanImage(video,canvas);
        if(value)submit(value);
        else timer=setTimeout(frame,180);
      }
      await frame();
    }catch{if(token===version){stop();message.textContent='Camera unavailable. Allow camera access or use a USB reader or typed code.'}}
  };
  scanner.showModal();
}

export function scanField(mode,books,loans,fields){
  if(!['issue','return','book','editBook'].includes(mode))return;
  const button=document.createElement('button');
  button.type='button';button.textContent='Scan barcode';
  const note=document.createElement('p');note.setAttribute('role','status');
  fields.prepend(button,note);
  button.onclick=()=>scan(value=>{
    if(mode==='book'||mode==='editBook'){fields.querySelector('[name=isbn]').value=value;return}
    const book=matchBook(books,value);
    if(mode==='issue'){
      if(!book.available)throw Error('No copy available. Reserve this title in Catalog.');
      const select=fields.querySelector('[name=book]');
      select.value=book.id;select.dispatchEvent(new Event('change',{bubbles:true}));
    }else{
      const matches=loans.filter(l=>l.book===book.id&&!l.returned);
      if(!matches.length)throw Error('There are no open loans for this book.');
      const select=fields.querySelector('[name=loan]');
      for(const option of select.options)option.hidden=Boolean(option.value)&&!matches.some(l=>l.id===+option.value);
      select.value=matches.length===1?matches[0].id:'';
      select.dispatchEvent(new Event('change',{bubbles:true}));
      note.textContent=matches.length>1?'Multiple borrowers hold this title. Select the correct borrower.':'';
    }
  });
}
