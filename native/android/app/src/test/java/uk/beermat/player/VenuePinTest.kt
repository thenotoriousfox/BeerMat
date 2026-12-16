package uk.beermat.player

import org.junit.Assert.assertEquals
import org.junit.Test
import uk.beermat.player.ui.VenuePin

/** A venue's pin on the Find a quiz map points at the venue with its tip: the bottom middle of the icon. */
class VenuePinTest {
    @Test fun theTipMeetsTheVenue() {
        assertEquals(0.5f, VenuePin.ANCHOR_U, 0f)
        assertEquals("the bottom of the icon, not its centre", 1.0f, VenuePin.ANCHOR_V, 0f)
    }
}
