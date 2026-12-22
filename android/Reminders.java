package app.razberi.pocket;
import android.app.*;
import android.content.*;
import org.json.*;
import java.util.*;

public final class Reminders extends BroadcastReceiver {
    static void schedule(Context context,String json) {
        SharedPreferences prefs=context.getSharedPreferences("reminders",Context.MODE_PRIVATE);
        AlarmManager alarms=context.getSystemService(AlarmManager.class);
        PendingIntent alarm=PendingIntent.getBroadcast(context,0,new Intent(context,Reminders.class),
            PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        try {
            long now=System.currentTimeMillis(),next=Long.MAX_VALUE;
            JSONArray pending=new JSONArray();
            JSONArray previous=new JSONArray(prefs.getString("pending","[]"));
            Set<String> scheduled=new HashSet<>();
            for(int i=0;i<previous.length();i++)scheduled.add(previous.getJSONObject(i).toString());
            JSONArray list=json==null?previous:new JSONArray(json);
            int due=0;
            for(int i=0;i<list.length();i++){
                JSONObject entry=list.getJSONObject(i);
                long at=entry.getLong("at");
                if(at>now){pending.put(entry);next=Math.min(next,at);}
                else if(scheduled.contains(entry.toString()))due++;
            }
            prefs.edit().putString("pending",pending.toString()).apply();
            if(next==Long.MAX_VALUE)alarms.cancel(alarm);
            else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,alarm);
            if(due>0){
                NotificationManager manager=context.getSystemService(NotificationManager.class);
                manager.createNotificationChannel(new NotificationChannel("reminders","Напоминания",NotificationManager.IMPORTANCE_HIGH));
                Intent intent=new Intent(context,MainActivity.class).setAction("app.razberi.REMIND");
                manager.notify(7,new Notification.Builder(context,"reminders").setSmallIcon(R.drawable.pocket)
                    .setContentTitle("Разбери потом").setContentText("Время напоминания. Записей: "+due)
                    .setContentIntent(PendingIntent.getActivity(context,2,intent,PendingIntent.FLAG_IMMUTABLE))
                    .setAutoCancel(true).build());
            }
        }catch(JSONException|SecurityException ignored){}
    }
    @Override public void onReceive(Context context,Intent intent) {schedule(context,null);}
}
