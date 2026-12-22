#if CHECK_UPDATE
using System;
using System.IO;
using System.Reflection;
using System.Linq;
using System.Security.Cryptography;
using System.Web.Script.Serialization;

internal static class UpgradeCheck {
    static void Reject(Action action) {
        try {action();}
        catch(InvalidDataException){return;}
        throw new Exception("Invalid update was accepted");
    }
    static int Main(string[] args) {
        string path=Assembly.GetExecutingAssembly().Location;
        string log=Path.Combine(Path.GetDirectoryName(path),"result.txt");
        try {
            byte[] old=File.ReadAllBytes(path),exe=File.ReadAllBytes(args[0]),sig=File.ReadAllBytes(args[0]+".sig");
            string version=AssemblyName.GetAssemblyName(args[0]).Version.ToString(3);
            string digest;
            using(var sha=SHA256.Create())digest=BitConverter.ToString(sha.ComputeHash(exe)).Replace("-","").ToLowerInvariant();
            var json=new JavaScriptSerializer().Serialize(new {
                tag_name="v"+version, draft=false, prerelease=false,
                assets=new[]{new {name="Razberi.exe",size=exe.Length,digest="sha256:"+digest},
                             new {name="Razberi.exe.sig",size=sig.Length,digest=""}}
            });
            Release release=Release.Parse(json,Release.Current);
            release.Verify(exe,sig);
            if(Release.Parse(json,release.Number)!=null)throw new Exception("Repeated upgrade");
            Reject(()=>Release.Parse(json.Replace("Razberi.exe.sig","missing"),Release.Current));
            Reject(()=>Release.Parse(json.Replace("false","true"),Release.Current));
            Reject(()=>Release.Fetch("http://github.com/",1024));
            sig[0]^=1;
            Reject(()=>release.Verify(exe,sig));
            sig[0]^=1;
            exe[0]^=1;
            Reject(()=>release.Verify(exe,sig));
            exe[0]^=1;
            Reject(()=>Release.Replace(path,exe,new Version(99,0,0)));
            var backup=Release.Replace(path,exe,release.Number);
            if(!File.ReadAllBytes(path).SequenceEqual(exe))throw new Exception("Replacement failed");
            Release.Rollback(path,backup);
            if(!File.ReadAllBytes(path).SequenceEqual(old))throw new Exception("Rollback failed");
            File.WriteAllText(log,"release metadata, signature, rejection, live replacement and rollback OK");
            return 0;
        } catch(Exception error){File.WriteAllText(log,error.ToString());return 1;}
    }
}
#endif
