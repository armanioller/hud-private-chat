// Instale na barra, que deve ser o prim raiz da HUD.
string RESTORE_KEY = "chatHud.dragAppearance";
vector dragAnchor;
vector dragOrigin;
float lastTouch;
integer dragging;

restoreBar()
{
    dragging = FALSE;
    llSetTimerEvent(0.0);
    string saved = llLinksetDataRead(RESTORE_KEY);
    if (saved == "") return;

    list appearance = llCSV2List(saved);
    llSetLinkPrimitiveParamsFast(LINK_THIS, [
        PRIM_SIZE, (vector)llList2String(appearance, 0),
        PRIM_COLOR, (integer)llList2String(appearance, 1),
        (vector)llList2String(appearance, 2), (float)llList2String(appearance, 3)
    ]);
    llLinksetDataDelete(RESTORE_KEY);
}

moveHud()
{
    if (llDetectedTouchFace(0) == TOUCH_INVALID_FACE) return;
    vector offset = llDetectedTouchPos(0) - dragAnchor;
    vector destination = dragOrigin + <0.0, offset.y, offset.z>;
    if (llVecDist(destination, llGetLocalPos()) < 0.001) return;
    llSetLinkPrimitiveParamsFast(LINK_THIS, [PRIM_POS_LOCAL, destination]);
}

default
{
    state_entry()
    {
        if (llGetLinkNumber() <= LINK_ROOT) restoreBar();
    }

    attach(key wearer)
    {
        if (llGetLinkNumber() <= LINK_ROOT) restoreBar();
    }

    touch_start(integer count)
    {
        integer point = llGetAttached();
        if (point < ATTACH_HUD_CENTER_2 || point > ATTACH_HUD_BOTTOM_RIGHT) return;
        if (llDetectedKey(0) != llGetOwner() || dragging) return;
        if (llGetLinkNumber() != LINK_ROOT || llDetectedLinkNumber(0) != LINK_ROOT) return;

        integer face = llDetectedTouchFace(0);
        if (face == TOUCH_INVALID_FACE) return;
        vector size = llGetScale();
        vector color = llGetColor(face);
        float alpha = llGetAlpha(face);
        string saved = llList2CSV([size, face, color, alpha]);
        if (llLinksetDataWrite(RESTORE_KEY, saved) != 0) return;

        dragAnchor = llDetectedTouchPos(0);
        dragOrigin = llGetLocalPos();
        lastTouch = llGetTime();
        dragging = TRUE;
        llSetTimerEvent(0.5);

        // Enlarge the non-media surface so touch updates follow the cursor across the HUD.
        llSetLinkPrimitiveParamsFast(LINK_THIS, [
            PRIM_SIZE, <size.x, 6.0, 6.0>,
            PRIM_COLOR, face, color, 0.15
        ]);
    }

    touch(integer count)
    {
        if (!dragging || llDetectedKey(0) != llGetOwner()) return;
        lastTouch = llGetTime();
        moveHud();
    }

    touch_end(integer count)
    {
        if (!dragging || llDetectedKey(0) != llGetOwner()) return;
        moveHud();
        restoreBar();
    }

    timer()
    {
        if (llGetTime() - lastTouch >= 2.0) restoreBar();
    }
}
