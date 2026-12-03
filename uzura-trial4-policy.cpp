// Uzura personal trial 4: C++17 policy, compiled to browser WebAssembly.
// JSON ABI is compatible with trials 1-3. Inputs are public product/slot metadata.
#include "uzura-trial4-json.hpp"
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>
using J=nlohmann::json;
constexpr uint32_t CAP=2097152;
static char input[CAP],output[CAP];static uint32_t out_len=0;
static unsigned char packet[65536];
static const J nil;static const std::string empty;static const J empty_array=J::array();
static const J& get(const J& v,const char* key){if(!v.is_object())return nil;auto it=v.find(key);return it==v.end()?nil:*it;}
static const J& at(const J& v,size_t i){return v.is_array()&&i<v.size()?v[i]:nil;}
static const J& arr(const J& v){return v.is_array()?v:empty_array;}
static const std::string& s(const J& v){return v.is_string()?v.get_ref<const std::string&>():empty;}
static bool b(const J& v){return v.is_boolean()&&v.get<bool>();}
static double n(const J& v){return v.is_number()?v.get<double>():0.;}
static std::string flat(std::string v){v.erase(std::remove(v.begin(),v.end(),' '),v.end());return v;}
static bool contains(const std::string& a,const std::string& b){return a.find(b)!=std::string::npos;}
static std::vector<uint16_t> utf16(const std::string& s){
 std::vector<uint16_t> out;
 for(size_t i=0;i<s.size();){uint32_t c=(unsigned char)s[i++];int left=0;if(c>=240){c&=7;left=3;}else if(c>=224){c&=15;left=2;}else if(c>=192){c&=31;left=1;}while(left--&&i<s.size())c=(c<<6)|((unsigned char)s[i++]&63);if(c>65535){c-=65536;out.push_back(0xd800+(c>>10));out.push_back(0xdc00+(c&1023));}else out.push_back(c);}
 return out;
}
static bool near(const std::string& x,const std::string& y){auto a=utf16(x),b=utf16(y);if(a.size()>b.size()+1||b.size()>a.size()+1)return false;size_t i=0,j=0,d=0;while(i<a.size()&&j<b.size()){if(a[i]==b[j]){i++;j++;continue;}if(++d>1)return false;if(a.size()>b.size())i++;else if(b.size()>a.size())j++;else{i++;j++;}}return d+a.size()-i+b.size()-j<=1;}
static bool matches(const std::string& text,const J& words){
 if(arr(words).empty())return false;
 for(auto& wj:arr(words)){const auto& w=s(wj);bool ok=contains(text,w)||contains(flat(text),w);if(!ok&&utf16(w).size()>=5){size_t p=0;for(;;){auto e=text.find(' ',p);if(near(text.substr(p,e==std::string::npos?e:e-p),w)){ok=true;break;}if(e==std::string::npos)break;p=e+1;}}if(!ok)return false;}return true;
}
static bool color(const std::string& v,const std::string& w){return v==w||contains(v,w)||contains(flat(v),flat(w));}
static std::string alias(const std::string& w){if(w=="xs")return "xsmall";if(w=="s")return "small";if(w=="m")return "medium";if(w=="l")return "large";if(w=="xl")return "xlarge";if(w=="xxl"||w=="2xl")return "xxlarge";if(w=="xxxl"||w=="3xl")return "xxxlarge";return "";}
static bool size_ok(const std::string& v,const std::string& w){if(w.empty()||v==w||(!alias(w).empty()&&alias(w)==v))return true;auto a=v.find('(');if(a!=std::string::npos){auto z=v.find(')',a+1);if(z!=std::string::npos){auto inner=v.substr(a+1,z-a-1);if(!inner.empty()&&(inner==w||(!alias(inner).empty()&&alias(inner)==alias(w))))return true;}}return v.substr(0,a)==w;}
static const J& pick(const std::vector<const J*>& pool,double r){if(pool.empty()||!(r>=0&&r<1))return nil;return *pool[static_cast<size_t>(r*pool.size())];}
static J policy(const std::string& op,const J& d){
 if(op=="health")return true;
 if(op=="shop_matches"){J out=J::array();for(auto& q:arr(get(d,"queries"))){J row=J::array();for(auto& t:arr(get(d,"texts")))row.push_back(matches(s(t),q));out.push_back(std::move(row));}return out;}
 if(op=="variant"){
  const auto& vs=arr(get(d,"variants"));std::vector<size_t> ids;for(size_t i=0;i<vs.size();i++)ids.push_back(i);const auto& colors=arr(get(d,"colors"));
  if(!colors.empty()){
   if(b(get(d,"hasColor"))){std::vector<size_t> found;for(auto& group:colors){found.clear();for(auto i:ids){bool match=false;for(auto& w:arr(group))match|=color(s(get(vs[i],"color")),s(w));if(match)found.push_back(i);}if(std::any_of(found.begin(),found.end(),[&](size_t i){return b(get(vs[i],"ok"));}))break;}ids=found;}
   else {bool match=false;for(auto& group:colors)for(auto& w:arr(group))match|=color(s(get(d,"text")),s(w));if(!match)return nullptr;}
  }
  ids.erase(std::remove_if(ids.begin(),ids.end(),[&](size_t i){return !b(get(vs[i],"ok"));}),ids.end());
  const auto& sizes=get(d,"sizes");if(!sizes.is_null()){std::vector<size_t> found;for(auto& group:arr(sizes)){found.clear();for(auto i:ids){bool match=false;for(auto& w:arr(group))match|=size_ok(s(get(vs[i],"size")),s(w));if(match)found.push_back(i);}if(!found.empty())break;}ids=found;}
  double r=n(get(d,"random"));if(ids.empty()||!(r>=0&&r<1))return nullptr;return ids[static_cast<size_t>(r*ids.size())];
 }
 if(op=="pick_id"){
  const auto& ids=arr(get(d,"ids"));std::vector<const J*> pool;for(auto& x:ids)if(b(get(x,"listed"))&&b(get(x,"available")))pool.push_back(&x);
  const auto& selected=pick(pool,n(get(d,"random")));if(!selected.is_null())return get(selected,"id");
  double last=0;for(auto& x:ids)last=std::max(last,n(get(x,"at")));if(n(get(d,"now"))-last<1500)for(auto& x:ids)if(n(get(x,"at"))==last)return get(x,"id");
  pool.clear();for(auto& x:ids)if(!b(get(x,"listed")))pool.push_back(&x);if(pool.empty())for(auto& x:ids)pool.push_back(&x);return get(pick(pool,n(get(d,"random"))),"id");
 }
 if(op=="days"){
  const auto& dates=arr(get(d,"dates")),wanted=arr(get(d,"wanted"));if(wanted.empty())return dates;J out=J::array();
  for(auto& date:dates){const auto& x=s(date);if(x.size()<10)continue;auto two=[&](size_t i){return x[i]>='0'&&x[i]<='9'&&x[i+1]>='0'&&x[i+1]<='9'?(x[i]-'0')*10+x[i+1]-'0':-1;};int month=two(5),day=two(8);bool ok=false;for(auto& w:wanted)ok|=day==n(get(w,"d"))&&(n(get(w,"m"))==0||month==n(get(w,"m")));if(ok)out.push_back(date);}
  for(size_t i=out.size(),k=0;i>1;k++){--i;double r=n(at(get(d,"randoms"),k));if(r>=0&&r<1)std::swap(out[i],out[static_cast<size_t>(r*(i+1))]);}return out;
 }
 if(op=="slots"){
  const auto& times=arr(get(d,"times")),prio=get(d,"prio");std::vector<J> ranked;for(auto& t:times)if(get(prio,s(t).c_str()).is_number())ranked.push_back(t);
  std::stable_sort(ranked.begin(),ranked.end(),[&](const J& a,const J& b){return n(get(prio,s(a).c_str()))<n(get(prio,s(b).c_str()));});for(auto& t:times)if(get(prio,s(t).c_str()).is_null())ranked.push_back(t);
  J out=J::array();for(auto& t:ranked){const J* row=nullptr;for(auto& r:arr(get(d,"rows")))if(get(r,"time")==t){row=&r;break;}if(!row||(b(get(*row,"open"))&&!b(get(*row,"full"))&&!b(get(*row,"past"))&&!b(get(*row,"drawn"))&&(get(*row,"remaining").is_null()||n(get(*row,"remaining"))>0)))out.push_back(t);}return out;
 }
 return nullptr;
}
extern "C" {
char* input_ptr(){return input;}char* output_ptr(){return output;}uint32_t capacity(){return CAP;}uint32_t output_len(){return out_len;}
int process(uint32_t len){out_len=0;if(len>CAP)return -1;auto task=J::parse(input,input+len,nullptr,false);if(task.is_discarded()||!task.is_object())return -2;auto value=policy(s(get(task,"op")),get(task,"data"));std::string bytes=value.dump();if(bytes.size()>CAP)return -4;std::memcpy(output,bytes.data(),bytes.size());out_len=bytes.size();return 0;}
unsigned char* buffer_ptr(){return packet;}uint32_t buffer_capacity(){return sizeof(packet);}
int match_query(uint32_t len){
 if(len>sizeof(packet))return -1;size_t p=0;bool valid=true;
 auto number=[&](){if(p+4>len){valid=false;return uint32_t(0);}uint32_t x=packet[p]|(uint32_t(packet[p+1])<<8)|(uint32_t(packet[p+2])<<16)|(uint32_t(packet[p+3])<<24);p+=4;return x;};
 auto take=[&](uint32_t n){if(n>len-p){valid=false;return std::string();}std::string x(reinterpret_cast<char*>(packet+p),n);p+=n;return x;};
 uint32_t tl=number(),groups=number();auto title=take(tl);if(!valid||groups>len/4)return -1;bool all=groups>0;
 for(uint32_t i=0;i<groups;i++){uint32_t count=number();if(!valid||count>len/4)return -1;bool any=false;for(uint32_t j=0;j<count;j++){uint32_t n=number();auto w=take(n);if(!valid)return -1;any|=contains(title,w);}all&=any;}return valid&&p==len?(all?1:0):-1;
}
}
