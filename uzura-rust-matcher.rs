#![no_std]

// Rust/WebAssembly keyword matcher. All input is already normalized by the shared JS engine.
// Packet: title_len:u32, group_count:u32, title bytes, then [alias_count:u32, [len:u32, bytes]*]*.
const CAPACITY: usize = 65_536;
static mut INPUT: [u8; CAPACITY] = [0; CAPACITY];

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { loop {} }

#[no_mangle]
pub extern "C" fn buffer_ptr() -> *mut u8 { core::ptr::addr_of_mut!(INPUT).cast::<u8>() }
#[no_mangle]
pub extern "C" fn buffer_capacity() -> usize { CAPACITY }

fn number(data: &[u8], pos: &mut usize) -> Option<usize> {
    let bytes = data.get(*pos..pos.checked_add(4)?)?;
    *pos += 4;
    Some(u32::from_le_bytes([bytes[0],bytes[1],bytes[2],bytes[3]]) as usize)
}
fn take<'a>(data: &'a [u8], pos: &mut usize, len: usize) -> Option<&'a [u8]> {
    let end = pos.checked_add(len)?;
    let value = data.get(*pos..end)?;
    *pos = end;
    Some(value)
}
fn contains(text: &[u8], word: &[u8]) -> bool {
    word.is_empty() || (word.len() <= text.len() && text.windows(word.len()).any(|x| x == word))
}
fn parse(data: &[u8]) -> Option<bool> {
    let mut pos = 0;
    let title_len = number(data, &mut pos)?;
    let groups = number(data, &mut pos)?;
    let title = take(data, &mut pos, title_len)?;
    let mut all = groups > 0;
    if groups > data.len()/4 { return None; }
    for _ in 0..groups {
        let count = number(data, &mut pos)?;
        if count > data.len()/4 { return None; }
        let mut any = false;
        for _ in 0..count {
            let len = number(data, &mut pos)?;
            let word = take(data, &mut pos, len)?;
            any |= contains(title, word);
        }
        all &= any;
    }
    if pos == data.len() { Some(all) } else { None }
}
#[no_mangle]
pub extern "C" fn match_query(len: usize) -> i32 {
    if len > CAPACITY { return -1; }
    let data = unsafe { core::slice::from_raw_parts(core::ptr::addr_of!(INPUT).cast::<u8>(), len) };
    match parse(data) { Some(true) => 1, Some(false) => 0, None => -1 }
}
