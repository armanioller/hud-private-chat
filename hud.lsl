// Cole a URL pública do GitHub Pages e ajuste a face se necessário.
string SITE_URL = "https://armanioller.github.io/hud-private-chat/";
integer MEDIA_FACE = 0;

default
{
    state_entry()
    {
        integer result = llSetPrimMediaParams(MEDIA_FACE, [
            PRIM_MEDIA_HOME_URL, SITE_URL,
            PRIM_MEDIA_CURRENT_URL, SITE_URL,
            PRIM_MEDIA_AUTO_PLAY, TRUE,
            PRIM_MEDIA_AUTO_SCALE, TRUE,
            PRIM_MEDIA_AUTO_ZOOM, FALSE,
            PRIM_MEDIA_FIRST_CLICK_INTERACT, TRUE,
            PRIM_MEDIA_CONTROLS, PRIM_MEDIA_CONTROLS_MINI,
            PRIM_MEDIA_WIDTH_PIXELS, 640,
            PRIM_MEDIA_HEIGHT_PIXELS, 720,
            PRIM_MEDIA_PERMS_INTERACT, PRIM_MEDIA_PERM_OWNER,
            PRIM_MEDIA_PERMS_CONTROL, PRIM_MEDIA_PERM_OWNER
        ]);
        if (result != 0)
        {
            llOwnerSay("Não foi possível configurar a mídia. Confira a face " + (string)MEDIA_FACE + " (erro " + (string)result + ").");
        }
    }
}
