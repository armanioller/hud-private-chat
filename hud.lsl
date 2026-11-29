// Configure a cópia privada. Distribua o objeto inteiro sem permissão de modificar.
string SITE_URL = "https://armanioller.github.io/hud-private-chat/";
string DATABASE_URL = ""; // Sem barra final.
string API_KEY = "";
string HUD_EMAIL = "";
string HUD_PASSWORD = "";
string STARTUP_TEXTURE = "c1ae4dfe-7cce-9b75-e9f7-816cdfa959e2"; // Capa na face do chat.
integer MEDIA_FACE = 4;
integer THEME_INTERVAL = 3;
integer UNREAD_INTERVAL = 3;
integer UNREAD_FAST_SECONDS = 5;
integer GRANT_INTERVAL = 14400;
integer STARTUP_PROBE_DELAY = 15;
integer RECONNECT_CHANNEL = 578931427;
string RECONNECT_COMMAND = "hud-refresh-v9";
integer RECONNECT_INTERVAL = 10;
string BAR_COLOR_KEY = "chatHud.barColor";
string UNREAD_KEY = "chatHud.unread";
integer UNREAD_PANEL_OPEN_MESSAGE = 0x485544;
string DEFAULT_ACCENT = "#cef477";

key loginRequest = NULL_KEY;
key grantRequest = NULL_KEY;
key themeRequest = NULL_KEY;
key readyRequest = NULL_KEY;
key unreadRequest = NULL_KEY;
string pendingCode;
string probeCode;
string activeCode;
string authToken;
key avatar;
integer approved;
integer tokenUntil;
integer grantAt;
integer themeAt;
integer unreadAt;
integer unreadFastUntil;
integer retryAt;
integer readingAccent;
integer probeFirstGrant;
integer probeAt;
integer reconnectListen;
integer reconnectAt;

preparePanelTexture()
{
    integer sides = llGetNumberOfSides();
    integer hasCover = FALSE;
    if ((key)STARTUP_TEXTURE) hasCover = TRUE;
    list rules = [];
    integer face;
    for (face = 0; face < sides; ++face)
    {
        list appearance = llGetLinkPrimitiveParams(LINK_THIS, [PRIM_TEXTURE, face]);
        string current = llList2String(appearance, 0);
        string texture = current;
        if (face == MEDIA_FACE && hasCover) texture = STARTUP_TEXTURE;
        else if (current == TEXTURE_PLYWOOD) texture = TEXTURE_BLANK;
        if (texture != current)
            rules += [PRIM_TEXTURE, face, texture, llList2Vector(appearance, 1),
                llList2Vector(appearance, 2), llList2Float(appearance, 3)];
    }
    if (llGetListLength(rules)) llSetLinkPrimitiveParamsFast(LINK_THIS, rules);
}

showChat(string fragment)
{
    if (MEDIA_FACE >= llGetNumberOfSides())
    {
        llOwnerSay("Este prim não tem a face " + (string)MEDIA_FACE + ".");
        return;
    }

    // A navegação precisa mudar antes do #, inclusive quando o viewer reaproveita a página.
    string url = SITE_URL + "?v=9&instance=" + (string)llGenerateKey() + fragment;
    integer result = llSetPrimMediaParams(MEDIA_FACE, [
        PRIM_MEDIA_HOME_URL, SITE_URL,
        PRIM_MEDIA_CURRENT_URL, url,
        PRIM_MEDIA_AUTO_PLAY, TRUE,
        PRIM_MEDIA_AUTO_SCALE, TRUE,
        PRIM_MEDIA_AUTO_ZOOM, FALSE,
        PRIM_MEDIA_FIRST_CLICK_INTERACT, TRUE,
        PRIM_MEDIA_CONTROLS, PRIM_MEDIA_CONTROLS_MINI,
        PRIM_MEDIA_WIDTH_PIXELS, 512,
        PRIM_MEDIA_HEIGHT_PIXELS, 512,
        PRIM_MEDIA_PERMS_INTERACT, PRIM_MEDIA_PERM_OWNER,
        PRIM_MEDIA_PERMS_CONTROL, PRIM_MEDIA_PERM_NONE
    ]);
    if (result != 0) llOwnerSay("Confira a face da mídia. Erro " + (string)result + ".");
    else if (MEDIA_FACE != 0 && llList2String(llGetPrimMediaParams(0, [PRIM_MEDIA_HOME_URL]), 0) == SITE_URL)
    {
        llClearPrimMedia(0);
    }
}

requestColor(string field)
{
    themeRequest = llHTTPRequest(DATABASE_URL + "/privateChatHud/room/theme/" + field + ".json?auth=" + llEscapeURL(authToken),
        [HTTP_METHOD, "GET"], "");
    if (themeRequest == NULL_KEY) themeAt = llGetUnixTime() + 40;
}

requestUnread(integer now)
{
    unreadAt = now + UNREAD_INTERVAL;
    if (now < unreadFastUntil) unreadAt = now + 1;
    unreadRequest = llHTTPRequest(DATABASE_URL + "/privateChatHud/grants/" + activeCode + "/unread.json?auth=" + llEscapeURL(authToken),
        [HTTP_METHOD, "GET"], "");
    if (unreadRequest == NULL_KEY) unreadAt = now + 20;
}

poll()
{
    if (!llGetAttached() || avatar != llGetOwner()) return;
    if (loginRequest != NULL_KEY || grantRequest != NULL_KEY || readyRequest != NULL_KEY) return;
    integer now = llGetUnixTime();
    integer needsGrant = now >= grantAt;
    integer needsProbe = probeCode != "" && now >= probeAt;
    integer needsTheme = approved && themeRequest == NULL_KEY && now >= themeAt;
    integer needsUnread = approved && activeCode != "" && unreadRequest == NULL_KEY && now >= unreadAt;
    if (now < retryAt || (!needsGrant && !needsProbe && !needsTheme && !needsUnread)) return;
    if (authToken == "" || now >= tokenUntil)
    {
        string credentials = llList2Json(JSON_OBJECT, ["email", HUD_EMAIL, "password", HUD_PASSWORD]);
        credentials = llJsonSetValue(credentials, ["returnSecureToken"], JSON_TRUE);
        loginRequest = llHTTPRequest("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + llEscapeURL(API_KEY),
            [HTTP_METHOD, "POST", HTTP_MIMETYPE, "application/json", HTTP_BODY_MAXLENGTH, 4096], credentials);
        if (loginRequest == NULL_KEY) retryAt = now + 15;
        return;
    }

    if (!needsGrant)
    {
        if (needsProbe)
        {
            readyRequest = llHTTPRequest(DATABASE_URL + "/privateChatHud/grants/" + probeCode + "/ready.json?auth=" + llEscapeURL(authToken),
                [HTTP_METHOD, "GET"], "");
            probeCode = "";
            return;
        }
        if (needsUnread) requestUnread(now);
        if (needsTheme)
        {
            themeAt = now + THEME_INTERVAL;
            readingAccent = FALSE;
            requestColor("barColor");
        }
        return;
    }

    string userName = llToLower(llGetUsername(avatar));
    if (userName == "")
    {
        retryAt = now + 5;
        return;
    }
    if (llGetSubString(userName, -9, -1) == ".resident") userName = llDeleteSubString(userName, -9, -1);
    string memberKey = llDumpList2String(llParseStringKeepNulls(userName, ["."], []), "~");
    pendingCode = (string)llGenerateKey();
    string grant = llList2Json(JSON_OBJECT, ["memberKey", memberKey, "avatar", (string)avatar, "issuedAt", now]);
    grantRequest = llHTTPRequest(DATABASE_URL + "/privateChatHud/grants/" + pendingCode + ".json?auth=" + llEscapeURL(authToken),
        [HTTP_METHOD, "PUT", HTTP_MIMETYPE, "application/json"], grant);
    if (grantRequest == NULL_KEY) retryAt = now + 15;
}

stop()
{
    llSetTimerEvent(0.0);
    if (reconnectListen) llListenRemove(reconnectListen);
    reconnectListen = 0;
    loginRequest = NULL_KEY;
    grantRequest = NULL_KEY;
    themeRequest = NULL_KEY;
    readyRequest = NULL_KEY;
    unreadRequest = NULL_KEY;
    pendingCode = "";
    probeCode = "";
    activeCode = "";
    authToken = "";
    avatar = NULL_KEY;
    approved = FALSE;
    grantAt = 0;
    themeAt = 0;
    unreadAt = 0;
    unreadFastUntil = 0;
    retryAt = 0;
    reconnectAt = 0;
    llLinksetDataDelete(UNREAD_KEY);
}

start()
{
    if (!llGetAttached())
    {
        stop();
        preparePanelTexture();
        return;
    }
    if (avatar == llGetOwner()) return;
    stop();
    preparePanelTexture();
    if (API_KEY == "" || DATABASE_URL == "" || HUD_EMAIL == "" || HUD_PASSWORD == "")
    {
        llOwnerSay("Complete a configuração Firebase na sua cópia privada do script.");
        return;
    }
    avatar = llGetOwner();
    probeFirstGrant = TRUE;
    reconnectListen = llListen(RECONNECT_CHANNEL, "", avatar, RECONNECT_COMMAND);
    llSetTimerEvent(1.0);
    poll();
}

reconnect()
{
    integer now = llGetUnixTime();
    if (!llGetAttached() || avatar != llGetOwner() || now < reconnectAt) return;
    if (loginRequest != NULL_KEY || grantRequest != NULL_KEY) return;
    reconnectAt = now + RECONNECT_INTERVAL;
    // Explicit retry supersedes work from the old page.
    probeFirstGrant = FALSE;
    probeCode = "";
    readyRequest = NULL_KEY;
    themeRequest = NULL_KEY;
    retryAt = 0;
    grantAt = 0;
    poll();
}

default
{
    state_entry() { start(); }

    on_rez(integer parameter)
    {
        if (!llGetAttached()) preparePanelTexture();
    }

    touch_start(integer count)
    {
        if (llDetectedKey(0) != llGetOwner() || !llGetAttached()) return;
        if (avatar != llGetOwner())
        {
            start();
            return;
        }
        if (!approved)
        {
            reconnect();
        }
    }

    attach(key id)
    {
        if (id != NULL_KEY) start();
        else stop();
    }

    changed(integer flags)
    {
        if (flags & CHANGED_OWNER) llResetScript();
    }

    timer() { poll(); }

    link_message(integer sender, integer command, string message, key id)
    {
        if (command != UNREAD_PANEL_OPEN_MESSAGE || message != "panel-open" || sender == llGetLinkNumber()
            || !approved || id != avatar) return;
        integer now = llGetUnixTime();
        unreadFastUntil = now + UNREAD_FAST_SECONDS;
        if (unreadAt <= now + UNREAD_INTERVAL) unreadAt = now;
        poll();
    }

    listen(integer channel, string name, key id, string message)
    {
        if (channel == RECONNECT_CHANNEL && id == llGetOwner() && message == RECONNECT_COMMAND) reconnect();
    }

    http_response(key request, integer status, list metadata, string body)
    {
        if (!llGetAttached() || llGetOwner() != avatar) return;
        integer now = llGetUnixTime();
        if (request == loginRequest)
        {
            loginRequest = NULL_KEY;
            string token = llJsonGetValue(body, ["idToken"]);
            if (status != 200 || token == JSON_INVALID || token == "")
            {
                retryAt = now + 30;
                if (!approved) showChat("#offline");
                return;
            }
            authToken = token;
            tokenUntil = now + 3300;
            poll();
        }
        else if (request == grantRequest)
        {
            grantRequest = NULL_KEY;
            if (status == 200)
            {
                approved = TRUE;
                grantAt = now + GRANT_INTERVAL;
                activeCode = pendingCode;
                unreadRequest = NULL_KEY;
                unreadAt = now;
                if (probeFirstGrant)
                {
                    probeFirstGrant = FALSE;
                    probeCode = pendingCode;
                    probeAt = now + STARTUP_PROBE_DELAY;
                }
                string fragment = "#hud=" + pendingCode;
                string displayName = llGetDisplayName(avatar);
                if (displayName != "" && displayName != "???" && displayName != "Loading...")
                    fragment += "&display=" + llEscapeURL(displayName);
                showChat(fragment);
                poll();
            }
            else if (status == 401 || status == 403)
            {
                approved = FALSE;
                activeCode = "";
                unreadRequest = NULL_KEY;
                llLinksetDataDelete(UNREAD_KEY);
                grantAt = now + 60;
                showChat("#denied");
            }
            else
            {
                retryAt = now + 15;
                if (!approved) showChat("#offline");
            }
            pendingCode = "";
        }
        else if (request == readyRequest)
        {
            readyRequest = NULL_KEY;
            if (status == 200 && (body == "null" || body == "false")) grantAt = 0;
            poll();
        }
        else if (request == unreadRequest)
        {
            unreadRequest = NULL_KEY;
            if (status == 200)
            {
                integer count = (integer)body;
                if (count > 0 && count <= 999) llLinksetDataWrite(UNREAD_KEY, (string)count);
                else llLinksetDataDelete(UNREAD_KEY);
            }
            else
            {
                if (status == 401 || status == 403) llLinksetDataDelete(UNREAD_KEY);
                unreadAt = now + 5;
                if (status == 420 || status == 429) unreadAt = now + 20;
            }
        }
        else if (request == themeRequest)
        {
            themeRequest = NULL_KEY;
            if (status != 200)
            {
                themeAt = now + 60;
                return;
            }
            if (body == "null")
            {
                if (!readingAccent)
                {
                    readingAccent = TRUE;
                    requestColor("accent");
                }
                else llLinksetDataDelete(BAR_COLOR_KEY);
            }
            else if (llStringLength(body) == 9 && llGetSubString(body, 0, 1) == "\"#" && llGetSubString(body, -1, -1) == "\"")
            {
                string color = llGetSubString(body, 1, -2);
                if (readingAccent && llToLower(color) == DEFAULT_ACCENT) llLinksetDataDelete(BAR_COLOR_KEY);
                else llLinksetDataWrite(BAR_COLOR_KEY, color);
            }
        }
    }
}
