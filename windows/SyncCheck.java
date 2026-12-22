package app.razberi.pocket;

import java.net.*;
import java.nio.file.*;
import java.util.*;

public class SyncCheck {
    static void check(boolean ok, String label) {
        if (!ok) throw new AssertionError(label);
    }
    public static void main(String[] args) throws Exception {
        InetAddress local = InetAddress.getByName("127.0.0.1");
        Path saved = Paths.get("test-partner");
        String id = "31527340-1971-46ae-882b-24bd98c3f62a";
        try (LanClient client = new LanClient()) {
            if ("resume".equals(args[0])) {
                List<String> auth = Files.readAllLines(saved);
                client.connect(local, auth.get(0));
                check(client.call("AUTH " + auth.get(1)).equals("OK"), "resume auth");
                check(client.call("{\"op\":\"index\"}").contains(id), "resume index");
                String read = client.call("{\"op\":\"read\",\"id\":\"" + id + "\"}");
                check(read.contains("С телефона"), "restored remote note: " + read);
                check(client.call("{\"op\":\"write\",\"entry\":{\"id\":\"" + id +
                    "\",\"updated\":500,\"deleted\":true}}").equals("true"), "remote delete");
                Files.delete(saved);
            } else {
                String pin = client.connect(local, null);
                check(client.call("PROBE").equals("OK"), "probe");
                check(pin.startsWith(args[1]), "certificate mismatch");
                try {
                    client.connect(local, "invalid");
                    throw new AssertionError("incorrect fingerprint accepted");
                } catch (javax.net.ssl.SSLException expected) {}
                client.connect(local, pin);
                check(client.call("AUTH wrong").equals("DENIED"), "invalid token");
                client.connect(local, pin);
                check(client.call("PAIR invalid").equals("DENIED"), "invalid code");
                client.connect(local, pin);
                String answer = client.call("PAIR " + args[0]);
                check(answer.startsWith("TOKEN "), "pair: " + answer);
                Files.write(saved, Arrays.asList(pin, answer.substring(6)));
                check(client.call("{\"op\":\"index\"}").contains(args[2]), "initial index");
                String data = client.call("{\"op\":\"chunk\",\"id\":\"" + args[2] + "\",\"offset\":0}");
                check(data.equals("\"dGVzdCBkYXRh\""), "download: " + data);
                String entry = "{\"op\":\"write\",\"entry\":{\"id\":\"" + id + "\",\"kind\":\"note\"," +
                    "\"text\":\"С телефона\",\"created\":100,\"updated\":110,\"pinned\":false,\"folder\":\"inbox\"}}";
                check(client.call(entry).equals("true"), "upload");
            }
            check(client.call("DONE").equals("OK"), "finish");
        }
        System.out.println("OK");
    }
}
