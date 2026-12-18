import { useEffect, useState } from 'react';
import {
    AnyHabitStatus,
    fetchAnyHabitStatus,
} from '../../utils/anyhabitService';

// The connection state, read once. Null until it is known (or when it could
// not be read), so pages keep showing what they always showed.
export function useAnyHabitStatus(): AnyHabitStatus | null {
    const [status, setStatus] = useState<AnyHabitStatus | null>(null);
    useEffect(() => {
        let alive = true;
        fetchAnyHabitStatus()
            .then((s) => alive && setStatus(s))
            .catch(() => undefined);
        return () => {
            alive = false;
        };
    }, []);
    return status;
}
