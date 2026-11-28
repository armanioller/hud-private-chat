// Instale na barra, que deve ser o prim raiz da HUD.
float DRAG_ALPHA = 0.0; // Opacidade durante o arraste: 0.0 = invisível, 1.0 = opaca.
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
    list rules = [PRIM_SIZE, (vector)llList2String(appearance, 0)];
    integer i;
    for (i = 1; i < llGetListLength(appearance); i += 3)
    {
        rules += [PRIM_COLOR, (integer)llList2String(appearance, i),
            (vector)llList2String(appearance, i + 1), (float)llList2String(appearance, i + 2)];
    }
    llSetLinkPrimitiveParamsFast(LINK_THIS, rules);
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

        if (llDetectedTouchFace(0) == TOUCH_INVALID_FACE) return;
        vector size = llGetScale();
        list appearance = [size];
        list rules = [PRIM_SIZE, <size.x, 6.0, 6.0>];
        integer sides = llGetNumberOfSides();
        integer face;
        for (face = 0; face < sides; ++face)
        {
            vector color = llGetColor(face);
            appearance += [face, color, llGetAlpha(face)];
            rules += [PRIM_COLOR, face, color, DRAG_ALPHA];
        }
        if (llLinksetDataWrite(RESTORE_KEY, llList2CSV(appearance)) != 0) return;

        dragAnchor = llDetectedTouchPos(0);
        dragOrigin = llGetLocalPos();
        lastTouch = llGetTime();
        dragging = TRUE;
        llSetTimerEvent(0.5);

        // Enlarge the non-media surface so touch updates follow the cursor across the HUD.
        llSetLinkPrimitiveParamsFast(LINK_THIS, rules);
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
