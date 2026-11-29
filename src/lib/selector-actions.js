import { isDefaultProfile } from '../data/rea-profile.js';
import { FAVOURITE_SLOT_COUNT } from './profile-rules.js';

export function canDeleteProfile(record) {
    return Boolean(record?.id) && !isDefaultProfile(record);
}

export function shareCodeOf(value) {
    return String(value ?? '').trim();
}

export function favouriteMenuSlots(assignments, id) {
    const held = assignments ?? {};
    const slots = Array.from({ length: FAVOURITE_SLOT_COUNT }, (_, index) => held[index] ?? null);
    const onSlot = id ? slots.indexOf(id) : -1;
    return slots.map((holder, index) => ({
        number: index + 1,
        holder,
        current: onSlot === index,
        refused: onSlot >= 0,
    }));
}

export function toggleHiddenView({ showHidden, selectedId, activeId, remembered, listable }) {
    if (!showHidden) {
        return {
            showHidden: true,
            selectedId: null,
            activeId: null,
            remembered: { selectedId: selectedId ?? null, activeId: activeId ?? null },
        };
    }
    const wanted = remembered?.selectedId ?? null;
    const available = Boolean(wanted) && (listable ?? []).some((record) => record?.id === wanted);
    return {
        showHidden: false,
        selectedId: available ? wanted : null,
        activeId: available ? (remembered.activeId ?? wanted) : null,
        remembered: null,
    };
}
