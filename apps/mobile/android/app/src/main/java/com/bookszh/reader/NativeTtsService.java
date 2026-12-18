package com.bookszh.reader;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;

/**
 * 前台服务：让进程在息屏/后台时保持存活，并提供锁屏/通知栏的朗读控制。
 */
public class NativeTtsService extends Service {

    public static final String ACTION_TOGGLE = "com.bookszh.reader.tts.TOGGLE";
    public static final String ACTION_NEXT = "com.bookszh.reader.tts.NEXT";
    public static final String ACTION_PREV = "com.bookszh.reader.tts.PREV";
    public static final String ACTION_STOP = "com.bookszh.reader.tts.STOP";

    private static final String CHANNEL_ID = "native_tts";
    private static final int NOTIFICATION_ID = 7799;
    private static NativeTtsService instance;

    private MediaSession mediaSession;

    public static void ensureRunning(Context context) {
        Intent i = new Intent(context, NativeTtsService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(i);
            else context.startService(i);
        } catch (Exception ignored) { }
    }

    public static void stop(Context context) {
        try { context.stopService(new Intent(context, NativeTtsService.class)); } catch (Exception ignored) { }
    }

    public static void updateNotification(Context context) {
        NativeTtsService s = instance;
        if (s != null) s.refreshNotification();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        createChannel();
        mediaSession = new MediaSession(this, "books-zh-native-tts");
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { NativeTtsController.getInstance(NativeTtsService.this).resume(); }
            @Override public void onPause() { NativeTtsController.getInstance(NativeTtsService.this).pause(); }
            @Override public void onSkipToNext() { NativeTtsController.getInstance(NativeTtsService.this).nextFromNotification(); }
            @Override public void onSkipToPrevious() { NativeTtsController.getInstance(NativeTtsService.this).prevFromNotification(); }
            @Override public void onStop() { NativeTtsController.getInstance(NativeTtsService.this).stopFromNotification(); }
        });
        mediaSession.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        NativeTtsController controller = NativeTtsController.getInstance(this);
        String action = intent == null ? null : intent.getAction();
        if (ACTION_TOGGLE.equals(action)) controller.toggleFromNotification();
        else if (ACTION_NEXT.equals(action)) controller.nextFromNotification();
        else if (ACTION_PREV.equals(action)) controller.prevFromNotification();
        else if (ACTION_STOP.equals(action)) controller.stopFromNotification();

        if ("idle".equals(controller.getState())) {
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }
        startForegroundCompat(buildNotification(controller));
        return START_NOT_STICKY;
    }

    private void refreshNotification() {
        NativeTtsController controller = NativeTtsController.getInstance(this);
        if ("idle".equals(controller.getState())) {
            stopForegroundCompat();
            stopSelf();
            return;
        }
        Notification n = buildNotification(controller);
        updatePlaybackState(controller);
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIFICATION_ID, n);
        } catch (Exception ignored) { }
    }

    @Override
    public void onDestroy() {
        stopForegroundCompat();
        if (mediaSession != null) {
            try { mediaSession.setActive(false); mediaSession.release(); } catch (Exception ignored) { }
            mediaSession = null;
        }
        if (instance == this) instance = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "朗读播放", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("后台朗读与锁屏控制");
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
    }

    private PendingIntent contentIntent() {
        Intent launch = new Intent(this, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getActivity(this, 0, launch, flags);
    }

    private PendingIntent actionIntent(String action, int reqCode) {
        Intent i = new Intent(this, NativeTtsService.class).setAction(action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getService(this, reqCode, i, flags);
    }

    private Notification.Action notifAction(int iconRes, String title, PendingIntent pi) {
        return new Notification.Action.Builder(Icon.createWithResource(this, iconRes), title, pi).build();
    }

    private Notification buildNotification(NativeTtsController controller) {
        boolean playing = "playing".equals(controller.getState());
        String title = controller.getTitle();
        String text = controller.getNotificationText();

        PendingIntent togglePi = actionIntent(ACTION_TOGGLE, 1);
        PendingIntent nextPi = actionIntent(ACTION_NEXT, 2);
        PendingIntent prevPi = actionIntent(ACTION_PREV, 3);
        PendingIntent stopPi = actionIntent(ACTION_STOP, 4);

        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) b = new Notification.Builder(this, CHANNEL_ID);
        else b = new Notification.Builder(this);

        b.setSmallIcon(com.bookszh.reader.R.drawable.ic_stat_tts)
                .setContentTitle(title)
                .setContentText(text)
                .setContentIntent(contentIntent())
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setCategory(Notification.CATEGORY_TRANSPORT)
                .addAction(notifAction(android.R.drawable.ic_media_previous, "上一段", prevPi))
                .addAction(notifAction(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play, playing ? "暂停" : "继续", togglePi))
                .addAction(notifAction(android.R.drawable.ic_media_next, "下一段", nextPi))
                .addAction(notifAction(android.R.drawable.ic_menu_close_clear_cancel, "停止", stopPi));

        if (mediaSession != null) {
            Notification.MediaStyle style = new Notification.MediaStyle()
                    .setMediaSession(mediaSession.getSessionToken())
                    .setShowActionsInCompactView(0, 1, 2);
            b.setStyle(style);
        }
        return b.build();
    }

    private void updatePlaybackState(NativeTtsController controller) {
        if (mediaSession == null || Build.VERSION.SDK_INT < 21) return;
        boolean playing = "playing".equals(controller.getState());
        long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE
                | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_STOP
                | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS;
        PlaybackState st = new PlaybackState.Builder()
                .setActions(actions)
                .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, playing ? 1f : 0f)
                .build();
        mediaSession.setPlaybackState(st);
    }

    private void startForegroundCompat(Notification n) {
        updatePlaybackState(NativeTtsController.getInstance(this));
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIFICATION_ID, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, n);
            }
        } catch (Exception e) {
            try { startForeground(NOTIFICATION_ID, n); } catch (Exception ignored) { }
        }
    }

    private void stopForegroundCompat() {
        try {
            if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
            else stopForeground(true);
        } catch (Exception ignored) { }
    }
}
