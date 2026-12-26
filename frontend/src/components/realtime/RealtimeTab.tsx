import { useState } from "react";
import { lastOpenRide, rememberOpenRide } from "../../realtime/rideStore";
import { useRides } from "../../realtime/useRides";
import RideList from "./RideList";
import RideLive from "./RideLive";

export interface RealtimeTabProps {
  userId: string | null;
  etaMarginOpen: number;
  etaMarginClose: number;
  onGoToRaceSheet: () => void;
}

/** The rider's rides, or the one that is open. Reopens the last one. */
export default function RealtimeTab(props: RealtimeTabProps) {
  // Another account starts over with its own rides.
  return <RidesOfUser key={props.userId ?? ""} {...props} />;
}

function RidesOfUser({
  userId,
  etaMarginOpen,
  etaMarginClose,
  onGoToRaceSheet,
}: RealtimeTabProps) {
  const { rides, loading, error, refresh, renameRide, deleteRide } = useRides(userId);
  const [openId, setOpenId] = useState<string | null>(() =>
    userId ? lastOpenRide(userId) : null,
  );

  const open = (id: string | null) => {
    if (userId) rememberOpenRide(userId, id);
    setOpenId(id);
  };

  if (openId)
    return (
      <RideLive
        key={openId}
        userId={userId}
        rideId={openId}
        etaMarginOpen={etaMarginOpen}
        etaMarginClose={etaMarginClose}
        onBack={() => {
          open(null);
          refresh();
        }}
        onDelete={async (id) => {
          await deleteRide(id);
          open(null);
        }}
      />
    );
  return (
    <RideList
      rides={rides}
      loading={loading}
      error={error}
      onRefresh={refresh}
      onOpen={open}
      onRename={renameRide}
      onDelete={deleteRide}
      onGoToRaceSheet={onGoToRaceSheet}
    />
  );
}
