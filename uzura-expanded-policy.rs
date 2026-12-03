use serde_json::{Value as V,json};
const CAP:usize=2_097_152;
static mut INPUT:[u8;CAP]=[0;CAP];static mut OUTPUT:[u8;CAP]=[0;CAP];static mut OUT_LEN:usize=0;
#[no_mangle]pub extern "C" fn input_ptr()->*mut u8{core::ptr::addr_of_mut!(INPUT).cast()}
#[no_mangle]pub extern "C" fn output_ptr()->*const u8{core::ptr::addr_of!(OUTPUT).cast()}
#[no_mangle]pub extern "C" fn capacity()->usize{CAP}
#[no_mangle]pub extern "C" fn output_len()->usize{unsafe{OUT_LEN}}
fn arr(v:&V)->&Vec<V>{v.as_array().expect("array")}
fn s(v:&V)->&str{v.as_str().unwrap_or("")}
fn b(v:&V)->bool{v.as_bool().unwrap_or(false)}
fn n(v:&V)->f64{v.as_f64().unwrap_or(0.0)}
fn pick<'a>(a:&[&'a V],r:f64)->Option<&'a V>{if !(0.0..1.0).contains(&r){return None}a.get((r*a.len() as f64) as usize).copied()}
fn near(a:&str,b:&str)->bool{
 let a:Vec<_>=a.encode_utf16().collect();let b:Vec<_>=b.encode_utf16().collect();if a.len().abs_diff(b.len())>1{return false}
 let(mut i,mut j,mut diff)=(0,0,0);while i<a.len()&&j<b.len(){if a[i]==b[j]{i+=1;j+=1;continue}diff+=1;if diff>1{return false}if a.len()>b.len(){i+=1}else if b.len()>a.len(){j+=1}else{i+=1;j+=1}}
 diff+a.len()-i+b.len()-j<=1
}
fn matches(t:&str,ws:&V)->bool{!arr(ws).is_empty()&&arr(ws).iter().all(|w|{let w=s(w);t.contains(w)||t.replace(' ',"").contains(w)||(w.encode_utf16().count()>=5&&t.split(' ').any(|x|near(x,w)))})}
fn color(v:&str,w:&str)->bool{v==w||v.contains(w)||v.replace(' ',"").contains(&w.replace(' ',""))}
fn alias(w:&str)->Option<&str>{match w{"xs"=>Some("xsmall"),"s"=>Some("small"),"m"=>Some("medium"),"l"=>Some("large"),"xl"=>Some("xlarge"),"xxl"|"2xl"=>Some("xxlarge"),"xxxl"|"3xl"=>Some("xxxlarge"),_=>None}}
fn size(v:&str,w:&str)->bool{
 if w.is_empty()||v==w||alias(w)==Some(v){return true}
 if let Some((_,tail))=v.split_once('('){if let Some((inner,_))=tail.split_once(')'){if !inner.is_empty()&&(inner==w||(alias(inner).is_some()&&alias(inner)==alias(w))){return true}}}
 v.split('(').next().unwrap_or("")==w
}
fn policy(op:&str,d:&V)->V{match op{
 "health"=>json!(true),
 "shop_matches"=>V::Array(arr(&d["queries"]).iter().map(|q|V::Array(arr(&d["texts"]).iter().map(|t|json!(matches(s(t),q))).collect())).collect()),
 "variant"=>{
  let vs=arr(&d["variants"]);let mut ids:Vec<usize>=(0..vs.len()).collect();let colors=arr(&d["colors"]);
  if !colors.is_empty(){if b(&d["hasColor"]){let mut found=vec![];for group in colors{found=ids.iter().copied().filter(|&i|arr(group).iter().any(|w|color(s(&vs[i]["color"]),s(w)))).collect();if found.iter().any(|&i|b(&vs[i]["ok"])){break}}ids=found;}else if !colors.iter().any(|g|arr(g).iter().any(|w|color(s(&d["text"]),s(w)))){return V::Null}}
  let avail:Vec<usize>=ids.into_iter().filter(|&i|b(&vs[i]["ok"])).collect();let r=n(&d["random"]);
  let pool=if d["sizes"].is_null(){avail}else{let mut found=vec![];for group in arr(&d["sizes"]){found=avail.iter().copied().filter(|&i|arr(group).iter().any(|w|size(s(&vs[i]["size"]),s(w)))).collect();if !found.is_empty(){break}}found};
  if pool.is_empty()||!(0.0..1.0).contains(&r){V::Null}else{json!(pool[(r*pool.len() as f64) as usize])}
 },
 "pick_id"=>{let ids=arr(&d["ids"]);let avail:Vec<_>=ids.iter().filter(|x|b(&x["listed"])&&b(&x["available"])).collect();if let Some(x)=pick(&avail,n(&d["random"])){return x["id"].clone()}let last=ids.iter().map(|x|n(&x["at"])).fold(0.0,f64::max);if n(&d["now"])-last<1500.0{if let Some(x)=ids.iter().find(|x|n(&x["at"])==last){return x["id"].clone()}}
 let mut pool:Vec<_>=ids.iter().filter(|x|!b(&x["listed"])).collect();if pool.is_empty(){pool=ids.iter().collect()}pick(&pool,n(&d["random"])).map(|x|x["id"].clone()).unwrap_or(V::Null)},
 "days"=>{let dates=arr(&d["dates"]);let want=arr(&d["wanted"]);if want.is_empty(){return d["dates"].clone()}let mut out:Vec<_>=dates.iter().filter(|date|{let date=s(date);let month=date.get(5..7).and_then(|x|x.parse::<u32>().ok());let day=date.get(8..10).and_then(|x|x.parse::<u32>().ok());want.iter().any(|w|day==Some(n(&w["d"]) as u32)&&(n(&w["m"])==0.0||month==Some(n(&w["m"]) as u32)))}).cloned().collect();for (k,i) in (1..out.len()).rev().enumerate(){let r=n(&d["randoms"][k]);if (0.0..1.0).contains(&r){out.swap(i,(r*(i+1) as f64) as usize)}}V::Array(out)},
 "slots"=>{let times=arr(&d["times"]);let prio=&d["prio"];let mut ranked:Vec<_>=times.iter().filter(|t|prio[s(t)].is_number()).cloned().collect();ranked.sort_by(|a,b|n(&prio[s(a)]).total_cmp(&n(&prio[s(b)])));ranked.extend(times.iter().filter(|t|prio[s(t)].is_null()).cloned());
 V::Array(ranked.into_iter().filter(|t|{let row=d["rows"].as_array().and_then(|rows|rows.iter().find(|r|r["time"]==*t));row.map(|r|b(&r["open"])&&!b(&r["full"])&&!b(&r["past"])&&!b(&r["drawn"])&&(r["remaining"].is_null()||n(&r["remaining"])>0.0)).unwrap_or(true)}).collect())},
 _=>V::Null}}
#[no_mangle]pub extern "C" fn process(len:usize)->i32{
 if len>CAP{return -1}let input=unsafe{core::slice::from_raw_parts(core::ptr::addr_of!(INPUT).cast::<u8>(),len)};
 let Ok(task)=serde_json::from_slice::<V>(input) else{return -2};let result=policy(s(&task["op"]),&task["data"]);
 let Ok(bytes)=serde_json::to_vec(&result) else{return -3};if bytes.len()>CAP{return -4}
 unsafe{core::ptr::copy_nonoverlapping(bytes.as_ptr(),core::ptr::addr_of_mut!(OUTPUT).cast::<u8>(),bytes.len());OUT_LEN=bytes.len()}0
}
