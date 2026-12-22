package app.razberi.pocket;

import android.util.Base64;
import java.io.*;
import java.net.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

final class Remote {
    static String run(String text) {
        JSONObject result=new JSONObject();
        HttpsURLConnection http=null;
        try {
            JSONObject job=new JSONObject(text);
            result.put("id",job.getString("id"));
            URL url=new URL(job.getString("url"));
            String kind=job.getString("kind");
            boolean dav=kind.equals("dav");
            if (!url.getProtocol().equals("https") || url.getUserInfo()!=null)throw new IOException();
            if(!dav){
                if(url.getPort()!=-1 && url.getPort()!=443)throw new IOException();
                for(InetAddress ip:InetAddress.getAllByName(url.getHost())){
                    if(ip.isSiteLocalAddress() || ip.isLoopbackAddress() || ip.isAnyLocalAddress() ||
                        ip.isLinkLocalAddress() || ip.isMulticastAddress() || (ip instanceof Inet6Address &&
                        (ip.getAddress()[0]&224)!=32))throw new IOException();
                }
            }
            int limit=dav?12582912:kind.equals("model")?3500000:kind.equals("page")?1048576:524288;
            http=(HttpsURLConnection)url.openConnection();
            http.setInstanceFollowRedirects(false);
            http.setConnectTimeout(12000);
            http.setReadTimeout(24000);
            http.setRequestProperty("User-Agent","Razberi/1.3");
            if(dav){
                http.setRequestProperty("Authorization","Basic "+job.getString("auth"));
                if(job.has("body")){
                    byte[] data=Base64.decode(job.getString("body"),Base64.NO_WRAP);
                    String etag=job.getString("etag");
                    if(data.length>limit || etag.isEmpty())throw new IOException();
                    http.setRequestMethod("PUT");
                    http.setRequestProperty(etag.equals("*")?"If-None-Match":"If-Match",etag);
                    http.setRequestProperty("Content-Type","application/octet-stream");
                    http.setFixedLengthStreamingMode(data.length);
                    http.setDoOutput(true);
                    try(OutputStream output=http.getOutputStream()){output.write(data);}
                }
            }
            int code=http.getResponseCode();
            result.put("status",code).put("etag",http.getHeaderField("ETag"));
            if(http.getContentType()!=null)result.put("type",http.getContentType().split(";")[0]);
            if(code==200 && !job.has("body")){
                ByteArrayOutputStream body=new ByteArrayOutputStream();
                try(InputStream input=http.getInputStream()){
                    byte[] buffer=new byte[32768];
                    for(int n;(n=input.read(buffer))!=-1;){
                        if(body.size()+n>limit){
                            if(kind.equals("page"))break;
                            throw new IOException();
                        }
                        body.write(buffer,0,n);
                    }
                }
                result.put("body",Base64.encodeToString(body.toByteArray(),Base64.NO_WRAP));
            }
        } catch(Exception error) {
            try {result.put("error","Не удалось загрузить данные. Проверьте адрес, размер и доступ к сети.");}
            catch(JSONException ignored){}
        } finally {if(http!=null)http.disconnect();}
        return result.toString();
    }
}
