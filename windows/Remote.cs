using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal sealed partial class PocketWindow {
    class HttpJob {
        public string id { get; set; }
        public string kind { get; set; }
        public string url { get; set; }
        public string auth { get; set; }
        public string body { get; set; }
        public string etag { get; set; }
    }
    static bool PublicHost(IPAddress ip) {
        if (ip.IsIPv4MappedToIPv6) ip=ip.MapToIPv4();
        var b=ip.GetAddressBytes();
        if(b.Length==16)return (b[0]&224)==32;
        return b[0]!=0 && b[0]!=10 && b[0]!=127 && b[0]<224 &&
            !(b[0]==169 && b[1]==254) && !(b[0]==192 && b[1]==168) &&
            !(b[0]==172 && b[1]>=16 && b[1]<32) && !(b[0]==100 && b[1]>=64 && b[1]<128);
    }
    static object FetchJob(HttpJob job) {
        var url=new Uri(job.url);
        bool dav=job.kind=="dav";
        if(url.Scheme!="https" || url.UserInfo.Length!=0 || (!dav && (!url.IsDefaultPort ||
            Dns.GetHostAddresses(url.DnsSafeHost).Any(a=>!PublicHost(a)))))throw new IOException();
        int limit=dav?12582912:job.kind=="model"?3500000:job.kind=="page"?1048576:524288;
        var request=(HttpWebRequest)WebRequest.Create(url);
        request.AllowAutoRedirect=false;
        request.Timeout=request.ReadWriteTimeout=24000;
        request.UserAgent="Razberi/1.3";
        request.AutomaticDecompression=DecompressionMethods.GZip|DecompressionMethods.Deflate;
        if(dav) {
            request.Headers[HttpRequestHeader.Authorization]="Basic "+job.auth;
            if(job.body!=null) {
                var data=Convert.FromBase64String(job.body);
                if(data.Length>limit || string.IsNullOrEmpty(job.etag))throw new IOException();
                request.Headers[job.etag=="*"?"If-None-Match":"If-Match"]=job.etag;
                request.Method="PUT";
                request.ContentType="application/octet-stream";
                request.ContentLength=data.Length;
                using(var output=request.GetRequestStream())output.Write(data,0,data.Length);
            }
        }
        HttpWebResponse response;
        try { response=(HttpWebResponse)request.GetResponse(); }
        catch(WebException ex) {response=ex.Response as HttpWebResponse;if(response==null)throw;}
        using(response)
        using(var input=response.GetResponseStream())
        using(var body=new MemoryStream()) {
            if((int)response.StatusCode==200 && job.body==null) {
                byte[] buffer=new byte[32768];
                int n;
                while((n=input.Read(buffer,0,buffer.Length))>0) {
                    if(body.Length+n>limit){
                        if(job.kind=="page")break;
                        throw new IOException();
                    }
                    body.Write(buffer,0,n);
                }
            }
            return new {job.id,status=(int)response.StatusCode,type=response.ContentType.Split(';')[0],
                etag=response.Headers["ETag"],body=Convert.ToBase64String(body.ToArray())};
        }
    }
    async void RequestHttps(string json) {
        var parser=new JavaScriptSerializer {MaxJsonLength=32000000};
        HttpJob job=null;
        try {
            var result=await Task.Run(()=>{
                job=parser.Deserialize<HttpJob>(json);
                return parser.Serialize(FetchJob(job));
            });
            Post("net:"+result);
        } catch { if(job!=null)Post("net:"+parser.Serialize(new {job.id,error="Не удалось загрузить данные. Проверьте адрес, размер и доступ к сети."})); }
    }
}
