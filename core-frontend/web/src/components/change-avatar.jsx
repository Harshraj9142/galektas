import FrameBox from './frame-box'
import StyledButton from './styled-button'
import useLocalStorageState from 'use-local-storage-state'
import { useState } from 'react'
import classNames from 'classnames'

// Local avatar list (replaces server-fetched avatars)
const LOCAL_AVATARS = [
  '/avatar-robot.png',
  '/nav-avatar-icon.png',
  '/nav-avatar-icon-s.png',
]

export default function ChangeAvatar({ onClose }) {
  const [user, setUser] = useLocalStorageState('userinfo', { defaultValue: { id: -1 } })
  const [selectPic, setSelectPic] = useState(user?.headPic || LOCAL_AVATARS[0])

  return (
    <FrameBox
      title={<div className='bg-[url("/title-avatar-selector.png")] bg-no-repeat bg-top h-[96px] -translate-y-1/2'></div>}
      onClose={onClose}
    >
      <div className='w-[560px] mx-10 my-24 text-center text-white'>
        <div className='flex flex-wrap gap-2 justify-center items-center'>
          {LOCAL_AVATARS.map((pic, i) => {
            return (
              <div
                className={classNames(
                  'w-24 h-24 relative overflow-hidden box-content p-0.5 border-2 border-black/80 bg-[rgb(50,50,50)] rounded-full hover:shadow-[0_0_10px_#fff000]',
                  selectPic === pic ? 'shadow-[0_0_10px_#fff000]' : ''
                )}
                key={`${i}_${pic}`}
                onClick={() => { setSelectPic(pic) }}
              >
                <div className='absolute inset-0 bg-no-repeat bg-center flex justify-center items-center bg-cover cursor-pointer shadow-[inset_0_3px_2px_rgba(255,255,255,.2),0_2px_1px_rgba(255,255,255,.2)]'
                  style={{ backgroundImage: `url("${pic}")` }}
                >
                  {selectPic === pic && <img src='/tick-icon.png' />}
                </div>
              </div>
            )
          })
          }
        </div>
      </div>
      <div className='flex justify-center'>
        <StyledButton className='bg-[#ff9000] m-2' roundedStyle='rounded-full' disabled={selectPic === user?.headPic}
          onClick={() => {
            setUser({ ...user, headPic: selectPic })
            onClose?.()
          }}
        >
          <div className='text-2xl'>CHANGE</div>
        </StyledButton>
      </div>
    </FrameBox>
  )
}