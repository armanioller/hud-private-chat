// Configure a cópia privada. Distribua o objeto inteiro sem permissão de modificar.
string SITE_URL = "https://armanioller.github.io/hud-private-chat/";
string DATABASE_URL = ""; // Sem barra final.
string API_KEY = "";
string HUD_EMAIL = "";
string HUD_PASSWORD = "";
integer MEDIA_FACE = 4;
integer THEME_INTERVAL = 3;
integer GRANT_INTERVAL = 14400;
string BAR_COLOR_KEY = "chatHud.barColor";
string DEFAULT_ACCENT = "#cef477";

key loginRequest = NULL_KEY;
key grantRequest = NULL_KEY;
key themeRequest = NULL_KEY;
string pendingCode;
string authToken;
key avatar;
integer approved;
integer tokenUntil;
integer grantAt;
integer themeAt;
integer retryAt;
integer readingAccent;

preparePanelTexture()
{
    integer sides = llGetNumberOfSides();
    list rules = [];
    integer face;
    for (face = 0; face < sides; ++face)
    {
        list appearance = llGetLinkPrimitiveParams(LINK_THIS, [PRIM_TEXTURE, face]);
        if (llList2String(appearance, 0) == TEXTURE_PLYWOOD)
            rules += [PRIM_TEXTURE, face, TEXTURE_BLANK, llList2Vector(appearance, 1),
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

    integer result = llSetPrimMediaParams(MEDIA_FACE, [
        PRIM_MEDIA_HOME_URL, SITE_URL,
        PRIM_MEDIA_CURRENT_URL, SITE_URL + "?v=8" + fragment,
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

poll()
{
    if (!llGetAttached() || loginRequest != NULL_KEY || grantRequest != NULL_KEY || themeRequest != NULL_KEY) return;
    integer now = llGetUnixTime();
    integer needsGrant = now >= grantAt;
    if (now < retryAt || (!needsGrant && (!approved || now < themeAt))) return;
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
        themeAt = now + THEME_INTERVAL;
        readingAccent = FALSE;
        requestColor("barColor");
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

start()
{
    llSetTimerEvent(0.0);
    loginRequest = NULL_KEY;
    grantRequest = NULL_KEY;
    themeRequest = NULL_KEY;
    authToken = "";
    approved = FALSE;
    grantAt = 0;
    themeAt = 0;
    retryAt = 0;
    if (!llGetAttached()) return;
    preparePanelTexture();
    if (API_KEY == "" || DATABASE_URL == "" || HUD_EMAIL == "" || HUD_PASSWORD == "")
    {
        llOwnerSay("Complete a configuração Firebase na sua cópia privada do script.");
        return;
    }
    avatar = llGetOwner();
    llSetTimerEvent(1.0);
    poll();
}

default
{
    state_entry() { start(); }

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
            grantAt = 0;
            poll();
        }
    }

    attach(key id)
    {
        if (id != NULL_KEY) start();
        else llSetTimerEvent(0.0);
    }

    changed(integer flags)
    {
        if (flags & CHANGED_OWNER) llResetScript();
    }

    timer() { poll(); }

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
                showChat("#hud=" + pendingCode);
                poll();
            }
            else if (status == 401 || status == 403)
            {
                approved = FALSE;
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
