// Configure a cópia privada. Distribua o objeto inteiro sem permissão de modificar.
string SITE_URL = "https://armanioller.github.io/hud-private-chat/";
string DATABASE_URL = ""; // Sem barra final.
string API_KEY = "";
string HUD_EMAIL = "";
string HUD_PASSWORD = "";
integer MEDIA_FACE = 4;

key loginRequest = NULL_KEY;
key grantRequest = NULL_KEY;
string pendingCode;
string memberKey;
key avatar;

showChat(string fragment)
{
    if (MEDIA_FACE >= llGetNumberOfSides())
    {
        llOwnerSay("Este prim não tem a face " + (string)MEDIA_FACE + ".");
        return;
    }

    integer result = llSetPrimMediaParams(MEDIA_FACE, [
        PRIM_MEDIA_HOME_URL, SITE_URL,
        PRIM_MEDIA_CURRENT_URL, SITE_URL + "?v=3" + fragment,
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

refreshAccess()
{
    if (!llGetAttached() || loginRequest != NULL_KEY || grantRequest != NULL_KEY) return;
    if (API_KEY == "" || DATABASE_URL == "" || HUD_EMAIL == "" || HUD_PASSWORD == "")
    {
        llOwnerSay("Complete a configuração Firebase na sua cópia privada do script.");
        return;
    }
    avatar = llGetOwner();
    string userName = llToLower(llGetUsername(avatar));
    if (userName == "")
    {
        llSetTimerEvent(5.0);
        return;
    }
    if (llGetSubString(userName, -9, -1) == ".resident") userName = llDeleteSubString(userName, -9, -1);
    memberKey = llDumpList2String(llParseStringKeepNulls(userName, ["."], []), "~");
    string body = llList2Json(JSON_OBJECT, ["email", HUD_EMAIL, "password", HUD_PASSWORD]);
    body = llJsonSetValue(body, ["returnSecureToken"], JSON_TRUE);
    loginRequest = llHTTPRequest("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + llEscapeURL(API_KEY),
        [HTTP_METHOD, "POST", HTTP_MIMETYPE, "application/json", HTTP_BODY_MAXLENGTH, 4096], body);
    if (loginRequest == NULL_KEY) llSetTimerEvent(15.0);
}

default
{
    state_entry() { refreshAccess(); }

    touch_start(integer count)
    {
        if (llDetectedKey(0) == llGetOwner()) refreshAccess();
    }

    attach(key id)
    {
        if (id != NULL_KEY) refreshAccess();
        else llSetTimerEvent(0.0);
    }

    changed(integer flags)
    {
        if (flags & CHANGED_OWNER) llResetScript();
    }

    timer()
    {
        llSetTimerEvent(0.0);
        refreshAccess();
    }

    http_response(key request, integer status, list metadata, string body)
    {
        if (request == loginRequest)
        {
            loginRequest = NULL_KEY;
            if (!llGetAttached() || llGetOwner() != avatar) return;
            string token = llJsonGetValue(body, ["idToken"]);
            if (status != 200 || token == JSON_INVALID || token == "")
            {
                showChat("#offline");
                return;
            }
            pendingCode = (string)llGenerateKey();
            string grant = llList2Json(JSON_OBJECT, ["memberKey", memberKey, "avatar", (string)avatar, "issuedAt", llGetUnixTime()]);
            grantRequest = llHTTPRequest(DATABASE_URL + "/privateChatHud/grants/" + pendingCode + ".json?auth=" + llEscapeURL(token),
                [HTTP_METHOD, "PUT", HTTP_MIMETYPE, "application/json"], grant);
            if (grantRequest == NULL_KEY) llSetTimerEvent(15.0);
        }
        else if (request == grantRequest)
        {
            grantRequest = NULL_KEY;
            if (!llGetAttached() || llGetOwner() != avatar) return;
            if (status == 200)
            {
                showChat("#hud=" + pendingCode);
                llSetTimerEvent(14400.0);
            }
            else if (status == 401 || status == 403) showChat("#denied");
            else showChat("#offline");
            pendingCode = "";
        }
    }
}
