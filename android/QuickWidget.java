package app.razberi.pocket;
import android.app.PendingIntent;
import android.appwidget.*;
import android.content.*;
import android.widget.RemoteViews;

public final class QuickWidget extends AppWidgetProvider {
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        Intent intent=new Intent(context,MainActivity.class).setAction("app.razberi.NEW");
        RemoteViews view=new RemoteViews(context.getPackageName(),R.layout.widget);
        view.setOnClickPendingIntent(R.id.new_entry,PendingIntent.getActivity(context,1,intent,
            PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT));
        manager.updateAppWidget(ids,view);
    }
}
